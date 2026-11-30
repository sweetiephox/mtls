// Package mtls is the Caddy plugin for mtls (github.com/sweetiephox/mtls): it follows
// the mtls server's access list and lets each site opt in to client-certificate access.
//
//	{
//		mtls {
//			server    http://127.0.0.1:7443     # or unix//run/mtls/mtls.sock
//			token_file /etc/caddy/mtls.token     # or: token {env.MTLS_TOKEN}
//		}
//	}
//
//	app.example.com {
//		mtls                       # any known certificate; or: mtls admins devs
//		reverse_proxy localhost:3000
//	}
//
//	mtls.example.com {
//		mtls_panel                 # the mtls admin panel
//	}
//
// Behind a gated site every request carries X-mTLS-Username and X-mTLS-Groups
// ("a,b,c"); the same values arrive from clients never.
package mtls

import (
	"context"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/caddyserver/caddy/v2"
	"go.uber.org/zap"
)

func init() {
	caddy.RegisterModule(new(App))
}

// Header names. Go canonicalises them (X-Mtls-Username); HTTP header names are
// case-insensitive, so services may read either spelling.
const (
	HeaderUsername = "X-mTLS-Username"
	HeaderGroups   = "X-mTLS-Groups"
	headerToken    = "X-Mtls-Proxy-Token"
)

// App holds the connection to the mtls server and the current access list. Configure
// it with the global `mtls` option.
type App struct {
	// Server is the mtls server: http(s)://host:port, or unix//path/to.sock.
	Server string `json:"server,omitempty"`
	// Token is the Caddy token (`mtls caddy-token`). Prefer TokenFile.
	Token string `json:"token,omitempty"`
	// TokenFile is a file holding the token.
	TokenFile string `json:"token_file,omitempty"`
	// CAFile is the CA certificate, if you'd rather not fetch it from the server.
	CAFile string `json:"ca_file,omitempty"`

	base      *url.URL
	transport *http.Transport
	token     string
	cachePath string
	caPEM     string
	caPool    *x509.CertPool
	state     atomic.Pointer[accessState]
	log       *zap.Logger
	cancel    context.CancelFunc
	done      chan struct{}
}

// CaddyModule returns the Caddy module information.
func (*App) CaddyModule() caddy.ModuleInfo {
	return caddy.ModuleInfo{ID: "mtls", New: func() caddy.Module { return new(App) }}
}

type entry struct {
	Username string
	Groups   []string
	Header   string // groups joined by ","
	NotAfter time.Time
}

type accessState struct {
	version int64
	byFP    map[string]*entry
}

// wire format of GET /caddy/v1/state
type wireState struct {
	Version int64  `json:"version"`
	CA      string `json:"ca"`
	Entries []struct {
		Fingerprint string   `json:"fingerprint"`
		Username    string   `json:"username"`
		Groups      []string `json:"groups"`
		NotAfter    int64    `json:"not_after"`
	} `json:"entries"`
}

var (
	nameRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9-]{0,63}$`)
	fpRe   = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

// Provision sets up the client and loads the CA and the last known access list.
func (a *App) Provision(ctx caddy.Context) error {
	a.log = ctx.Logger()
	if a.Server == "" {
		return errors.New("mtls: `server` is required")
	}
	if err := a.setupTransport(); err != nil {
		return err
	}
	a.token = a.Token
	if a.TokenFile != "" {
		b, err := os.ReadFile(a.TokenFile)
		if err != nil {
			return fmt.Errorf("mtls: token_file: %w", err)
		}
		a.token = strings.TrimSpace(string(b))
	}
	if a.token == "" {
		return errors.New("mtls: `token` or `token_file` is required")
	}
	if a.CAFile != "" {
		b, err := os.ReadFile(a.CAFile)
		if err != nil {
			return fmt.Errorf("mtls: ca_file: %w", err)
		}
		if err := a.setCA(string(b)); err != nil {
			return err
		}
	}
	a.state.Store(&accessState{version: -1, byFP: map[string]*entry{}})

	// The cache keeps sites working when Caddy starts while the server is down.
	sum := hashString(a.Server)
	a.cachePath = filepath.Join(caddy.AppDataDir(), "mtls", "state-"+sum[:12]+".json")
	if b, err := os.ReadFile(a.cachePath); err == nil {
		if err := a.apply(b, false); err != nil {
			a.log.Warn("ignoring the cached access list", zap.Error(err))
		}
	}
	// The TLS client-auth pool needs the CA now: fetch once if nothing gave it.
	if a.caPool == nil {
		fctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		if _, err := a.fetch(fctx, -1); err != nil {
			return fmt.Errorf("mtls: no cached state and the server is unreachable (%v); start the mtls server or set ca_file", err)
		}
	}
	return nil
}

func (a *App) setupTransport() error {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.ResponseHeaderTimeout = 40 * time.Second
	if path, ok := strings.CutPrefix(a.Server, "unix/"); ok {
		t.DialContext = func(ctx context.Context, _, _ string) (net.Conn, error) {
			var d net.Dialer
			return d.DialContext(ctx, "unix", path)
		}
		a.base = &url.URL{Scheme: "http", Host: "mtls"}
	} else {
		u, err := url.Parse(a.Server)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return fmt.Errorf("mtls: server must be http(s)://host:port or unix//path, got %q", a.Server)
		}
		u.Path = strings.TrimSuffix(u.Path, "/")
		a.base = u
	}
	a.transport = t
	return nil
}

// Start follows the access list in the background.
func (a *App) Start() error {
	ctx, cancel := context.WithCancel(context.Background())
	a.cancel = cancel
	a.done = make(chan struct{})
	go a.follow(ctx)
	return nil
}

// Stop ends the follower.
func (a *App) Stop() error {
	if a.cancel != nil {
		a.cancel()
		<-a.done
	}
	a.transport.CloseIdleConnections()
	return nil
}

func (a *App) follow(ctx context.Context) {
	defer close(a.done)
	backoff := time.Second
	failing := false
	for ctx.Err() == nil {
		_, err := a.fetch(ctx, a.state.Load().version)
		if err == nil {
			if failing {
				a.log.Info("access list feed restored")
			}
			failing, backoff = false, time.Second
			continue
		}
		if ctx.Err() != nil {
			return
		}
		if !failing {
			a.log.Warn("access list feed failing; keeping the last known list", zap.Error(err))
		}
		failing = true
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, 30*time.Second)
	}
}

// fetch long-polls the server once. It reports whether the state changed.
func (a *App) fetch(ctx context.Context, since int64) (bool, error) {
	u := *a.base
	u.Path += "/caddy/v1/state"
	u.RawQuery = "since=" + strconv.FormatInt(since, 10)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return false, err
	}
	req.Header.Set(headerToken, a.token)
	resp, err := (&http.Client{Transport: a.transport, Timeout: 45 * time.Second}).Do(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusNoContent:
		return false, nil
	case http.StatusOK:
	default:
		return false, fmt.Errorf("server answered %s", resp.Status)
	}
	var buf strings.Builder
	if _, err := ioCopyLimit(&buf, resp.Body, 32<<20); err != nil {
		return false, err
	}
	if err := a.apply([]byte(buf.String()), true); err != nil {
		return false, err
	}
	return true, nil
}

var cacheMu sync.Mutex

// apply validates a state document and swaps it in.
func (a *App) apply(b []byte, persist bool) error {
	var w wireState
	if err := json.Unmarshal(b, &w); err != nil {
		return fmt.Errorf("decoding the access list: %w", err)
	}
	st := &accessState{version: w.Version, byFP: make(map[string]*entry, len(w.Entries))}
	for _, e := range w.Entries {
		if !fpRe.MatchString(e.Fingerprint) || !nameRe.MatchString(e.Username) {
			return fmt.Errorf("access list: invalid entry %q/%q", e.Fingerprint, e.Username)
		}
		for _, g := range e.Groups {
			if !nameRe.MatchString(g) {
				return fmt.Errorf("access list: invalid group %q", g)
			}
		}
		st.byFP[e.Fingerprint] = &entry{
			Username: e.Username,
			Groups:   e.Groups,
			Header:   strings.Join(e.Groups, ","),
			NotAfter: time.Unix(e.NotAfter, 0),
		}
	}
	// Everything checked: only now touch the app's state.
	if a.caPool == nil {
		pool, err := parseCA(w.CA)
		if err != nil {
			return err
		}
		a.caPEM, a.caPool = w.CA, pool
	} else if strings.TrimSpace(w.CA) != strings.TrimSpace(a.caPEM) && a.CAFile == "" {
		a.log.Error("the mtls server's CA changed; reload Caddy to trust the new CA")
	}
	a.state.Store(st)
	if persist {
		cacheMu.Lock()
		defer cacheMu.Unlock()
		if err := writeAtomic(a.cachePath, b); err != nil {
			a.log.Warn("could not cache the access list", zap.Error(err))
		}
	}
	return nil
}

func (a *App) setCA(p string) error {
	pool, err := parseCA(p)
	if err != nil {
		return err
	}
	a.caPEM, a.caPool = p, pool
	return nil
}

func parseCA(p string) (*x509.CertPool, error) {
	pool := x509.NewCertPool()
	rest := []byte(p)
	n := 0
	for {
		var block *pem.Block
		block, rest = pem.Decode(rest)
		if block == nil {
			break
		}
		c, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			return nil, fmt.Errorf("mtls: CA certificate: %w", err)
		}
		if !c.IsCA {
			return nil, errors.New("mtls: the CA certificate is not a CA")
		}
		pool.AddCert(c)
		n++
	}
	if n == 0 {
		return nil, errors.New("mtls: no CA certificate")
	}
	return pool, nil
}

// lookup returns the user behind a client certificate (DER), or nil.
func (a *App) lookup(der []byte) *entry {
	sum := sha256Sum(der)
	e := a.state.Load().byFP[hex.EncodeToString(sum[:])]
	if e == nil || time.Now().After(e.NotAfter) {
		return nil
	}
	return e
}

var (
	_ caddy.App         = (*App)(nil)
	_ caddy.Provisioner = (*App)(nil)
)
