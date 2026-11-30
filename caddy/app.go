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
// On a host that uses `mtls`, identity headers sent by clients are always removed;
// requests the gate lets through carry X-mTLS-Username and X-mTLS-Groups ("a,b,c").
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
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/caddyserver/caddy/v2"
	"github.com/caddyserver/caddy/v2/modules/caddyhttp"
	"github.com/caddyserver/caddy/v2/modules/caddytls"
	"go.uber.org/zap"
)

func init() {
	caddy.RegisterModule(new(App))
}

// Header names. Go canonicalises them (X-Mtls-Username); HTTP header names are
// case-insensitive, so services may read either spelling.
const (
	HeaderUsername    = "X-mTLS-Username"
	HeaderGroups      = "X-mTLS-Groups"
	headerToken       = "X-Mtls-Proxy-Token"
	headerFingerprint = "X-Mtls-Fingerprint"
	// maxFeed matches the server's limit (internal/server.MaxFeed).
	maxFeed = 32 << 20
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
	// MaxStale, when set, is how long Caddy keeps using its last access list while the
	// feed is failing; after that every gated request is refused (fail closed). Zero
	// keeps the last list until the feed recovers.
	MaxStale caddy.Duration `json:"max_stale,omitempty"`

	ctx       caddy.Context
	used      atomic.Bool // a site's TLS policy trusts the mtls CA (CAPool)
	base      *url.URL
	transport *http.Transport
	token     string
	cachePath string
	caPEM     string
	caPool    *x509.CertPool
	state     atomic.Pointer[accessState]
	lastOK    atomic.Int64 // unix nanoseconds of the last good answer from the feed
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
	snapshot string
	byFP     map[string]*entry
}

// wire format of GET /caddy/v1/state
type wireState struct {
	Version  int64  `json:"version"`
	Snapshot string `json:"snapshot"`
	CA       string `json:"ca"`
	Entries  []struct {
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
	a.ctx = ctx
	a.log = ctx.Logger()
	if a.Server == "" {
		return errors.New("mtls: `server` is required")
	}
	if err := a.setupTransport(); err != nil {
		return err
	}
	// {env.NAME} (and other global placeholders) resolve here; Caddyfile {$NAME} already did.
	repl := caddy.NewReplacer()
	a.token = strings.TrimSpace(repl.ReplaceKnown(a.Token, ""))
	if a.TokenFile != "" {
		b, err := os.ReadFile(repl.ReplaceKnown(a.TokenFile, ""))
		if err != nil {
			return fmt.Errorf("mtls: token_file: %w", err)
		}
		a.token = strings.TrimSpace(string(b))
	}
	if a.token == "" {
		return errors.New("mtls: `token` or `token_file` is required (an {env.*} placeholder may have resolved to nothing)")
	}
	if strings.ContainsAny(a.token, "{}") {
		return errors.New("mtls: the token contains an unresolved placeholder")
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
	a.state.Store(&accessState{byFP: map[string]*entry{}})

	// Start from the server's current list when it answers; the cache only keeps sites
	// working when Caddy starts while the server is down.
	sum := hashString(a.Server)
	a.cachePath = filepath.Join(caddy.AppDataDir(), "mtls", "state-"+sum[:12]+".json")
	fctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	_, ferr := a.fetch(fctx, "")
	if ferr == nil {
		return nil
	}
	if b, err := os.ReadFile(a.cachePath); err == nil {
		if err := a.apply(b, false); err != nil {
			a.log.Warn("ignoring the cached access list", zap.Error(err))
		} else {
			if fi, err := os.Stat(a.cachePath); err == nil {
				a.lastOK.Store(fi.ModTime().UnixNano())
			}
			a.log.Warn("mtls server unreachable; starting from the cached access list", zap.Error(ferr))
			return nil
		}
	}
	return fmt.Errorf("mtls: the server is unreachable (%v) and there is no usable cached list; start the mtls server", ferr)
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
	a.warnHTTP3()
	return nil
}

// warnHTTP3 points out servers that ask for client certificates and also serve HTTP/3.
// Browsers move requests after the first one onto QUIC (Alt-Svc), and client certificates
// don't work reliably there: a page loads over TCP, then its API calls hang or fail. A
// plugin can't change a server's protocols, so this only says how to.
func (a *App) warnHTTP3() {
	if !a.used.Load() {
		return
	}
	v, err := a.ctx.AppIfConfigured("http")
	if err != nil {
		return
	}
	httpApp, ok := v.(*caddyhttp.App)
	if !ok {
		return
	}
	for _, name := range clientAuthH3Servers(httpApp) {
		a.log.Warn("this server serves HTTP/3, and browsers don't reliably send client certificates over QUIC; "+
			"turn it off with the global option `servers { protocols h1 h2 }`",
			zap.String("server", name), zap.Strings("protocols", httpApp.Servers[name].Protocols))
	}
}

// clientAuthH3Servers names the servers (sorted) that ask for client certificates and serve HTTP/3.
func clientAuthH3Servers(httpApp *caddyhttp.App) []string {
	var names []string
	for name, srv := range httpApp.Servers {
		if !slices.Contains(srv.Protocols, "h3") {
			continue
		}
		if slices.ContainsFunc(srv.TLSConnPolicies, func(cp *caddytls.ConnectionPolicy) bool {
			return cp.ClientAuthentication != nil && cp.ClientAuthentication.Mode != ""
		}) {
			names = append(names, name)
		}
	}
	slices.Sort(names)
	return names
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
		_, err := a.fetch(ctx, a.state.Load().snapshot)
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
func (a *App) fetch(ctx context.Context, since string) (bool, error) {
	u := *a.base
	u.Path += "/caddy/v1/state"
	u.RawQuery = url.Values{"since": {since}}.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return false, err
	}
	req.Header.Set(headerToken, a.token)
	client := &http.Client{
		Transport: a.transport,
		Timeout:   45 * time.Second,
		// Never follow a redirect: it would carry the token somewhere else.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	resp, err := client.Do(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusNoContent:
		a.markOK()
		return false, nil
	case http.StatusOK:
	default:
		return false, fmt.Errorf("server answered %s", resp.Status)
	}
	var buf strings.Builder
	if _, err := ioCopyLimit(&buf, resp.Body, maxFeed); err != nil {
		return false, err
	}
	if err := a.apply([]byte(buf.String()), true); err != nil {
		return false, err
	}
	a.markOK()
	return true, nil
}

func (a *App) markOK() {
	now := time.Now()
	a.lastOK.Store(now.UnixNano())
	if a.cachePath != "" {
		os.Chtimes(a.cachePath, now, now) // the cache's age is the list's age
	}
}

// stale reports whether the list is older than MaxStale allows.
func (a *App) stale() bool {
	if a.MaxStale <= 0 {
		return false
	}
	return time.Since(time.Unix(0, a.lastOK.Load())) > time.Duration(a.MaxStale)
}

var cacheMu sync.Mutex

// apply validates a state document and swaps it in.
func (a *App) apply(b []byte, persist bool) error {
	var w wireState
	if err := json.Unmarshal(b, &w); err != nil {
		return fmt.Errorf("decoding the access list: %w", err)
	}
	st := &accessState{byFP: make(map[string]*entry, len(w.Entries))}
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
	} else if a.CAFile == "" && strings.TrimSpace(w.CA) != strings.TrimSpace(a.caPEM) {
		// The TLS trust pool is fixed until a reload: installing a list for another CA
		// would pair the old trust with new permissions.
		return errors.New("the mtls server's CA changed; reload Caddy to switch to it (keeping the current list until then)")
	}
	st.snapshot = w.Snapshot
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

// lookup returns the user behind a client certificate (DER) and its fingerprint, or nil.
func (a *App) lookup(der []byte) (*entry, string) {
	sum := sha256Sum(der)
	fp := hex.EncodeToString(sum[:])
	e := a.state.Load().byFP[fp]
	if e == nil || time.Now().After(e.NotAfter) {
		return nil, fp
	}
	return e, fp
}

var (
	_ caddy.App         = (*App)(nil)
	_ caddy.Provisioner = (*App)(nil)
)
