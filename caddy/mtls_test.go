package mtls

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"math/big"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/caddyserver/caddy/v2"
	"github.com/caddyserver/caddy/v2/caddyconfig"
	"github.com/caddyserver/caddy/v2/caddyconfig/caddyfile"
	"github.com/caddyserver/caddy/v2/modules/caddyhttp"
	"github.com/caddyserver/caddy/v2/modules/caddytls"
	_ "github.com/caddyserver/caddy/v2/modules/standard"
	"go.uber.org/zap"
)

func selfSigned(t *testing.T, ca bool) (*x509.Certificate, string) {
	t.Helper()
	k, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	tmpl := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "x"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour), IsCA: ca, BasicConstraintsValid: true}
	der, _ := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &k.PublicKey, k)
	c, _ := x509.ParseCertificate(der)
	return c, string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
}

func newApp(t *testing.T, leaf *x509.Certificate, caPEM string) *App {
	a := &App{log: zap.NewNop(), CAFile: "set"}
	sum := sha256Sum(leaf.Raw)
	doc, _ := json.Marshal(map[string]any{"version": 3, "ca": caPEM, "entries": []map[string]any{{
		"fingerprint": hex.EncodeToString(sum[:]), "username": "alice", "groups": []string{"dev", "ops"},
		"not_after": time.Now().Add(time.Hour).Unix(),
	}}})
	if err := a.apply(doc, false); err != nil {
		t.Fatal(err)
	}
	return a
}

func TestApplyValidates(t *testing.T) {
	_, caPEM := selfSigned(t, true)
	a := &App{log: zap.NewNop()}
	for _, bad := range []string{
		`{"ca":"` + strings.ReplaceAll(caPEM, "\n", `\n`) + `","entries":[{"fingerprint":"zz","username":"a"}]}`,
		`{"ca":"` + strings.ReplaceAll(caPEM, "\n", `\n`) + `","entries":[{"fingerprint":"` + strings.Repeat("a", 64) + `","username":"a\nb"}]}`,
		`{"ca":"` + strings.ReplaceAll(caPEM, "\n", `\n`) + `","entries":[{"fingerprint":"` + strings.Repeat("a", 64) + `","username":"a","groups":["x,y"]}]}`,
		`{"ca":"","entries":[]}`,
	} {
		if err := a.apply([]byte(bad), false); err == nil {
			t.Errorf("accepted %s", bad)
		}
	}
}

func TestGate(t *testing.T) {
	ca, caPEM := selfSigned(t, true)
	leaf, _ := selfSigned(t, false)
	other, _ := selfSigned(t, false)
	_ = ca
	a := newApp(t, leaf, caPEM)

	run := func(g *Gate, cert *x509.Certificate) (int, http.Header) {
		var seen http.Header
		next := caddyhttp.HandlerFunc(func(w http.ResponseWriter, r *http.Request) error {
			seen = r.Header.Clone()
			return nil
		})
		req := httptest.NewRequest("GET", "https://app.example/", nil)
		req.Header.Set("X-Mtls-Username", "root")
		req.Header.Set("x-mtls-groups", "sudo")
		req.Header.Set(headerToken, "stolen")
		req.TLS = &tls.ConnectionState{}
		if cert != nil {
			req.TLS.PeerCertificates = []*x509.Certificate{cert}
		}
		repl := caddy.NewReplacer()
		req = req.WithContext(context.WithValue(req.Context(), caddy.ReplacerCtxKey, repl))
		w := httptest.NewRecorder()
		g.ServeHTTP(w, req, next)
		if seen == nil {
			return w.Code, nil
		}
		return 200, seen
	}

	g := &Gate{app: a}
	if code, _ := run(g, nil); code != 403 {
		t.Errorf("no cert: %d", code)
	}
	if code, _ := run(g, other); code != 403 {
		t.Errorf("unknown cert: %d", code)
	}
	code, h := run(g, leaf)
	if code != 200 || h.Get(HeaderUsername) != "alice" || h.Get(HeaderGroups) != "dev,ops" || h.Get(headerToken) != "" {
		t.Errorf("known cert: %d %v", code, h)
	}
	if code, _ := run(&Gate{app: a, Groups: []string{"admins"}}, leaf); code != 403 {
		t.Errorf("wrong group: %d", code)
	}
	if code, _ := run(&Gate{app: a, Groups: []string{"admins", "OPS"}}, leaf); code != 200 {
		t.Errorf("any group, case-insensitive: %d", code)
	}
}

func TestAdapt(t *testing.T) {
	cfg := `{
	mtls {
		server http://127.0.0.1:7443
		token secret
	}
}
a.example {
	mtls
	respond ok
}
b.example {
	mtls /admin/* editors Ops
	respond ok
}
c.example {
	mtls_panel
}
`
	out, _, err := caddyconfig.GetAdapter("caddyfile").Adapt([]byte(cfg), nil)
	if err != nil {
		t.Fatal(err)
	}
	s := string(out)
	for _, want := range []string{
		`"handler":"mtls"}`,
		`"groups":["editors","Ops"],"handler":"mtls","match":[{"path":["/admin/*"]}]`,
		`"handler":"mtls_panel"`,
		`"client_authentication":{"ca":{"provider":"mtls"},"mode":"verify_if_given"}`,
		`"sni":["a.example","b.example","c.example"]`,
		`"mtls":{"server":"http://127.0.0.1:7443","token":"secret"}`,
	} {
		if !strings.Contains(s, want) {
			t.Errorf("adapted config lacks %s\n%s", want, s)
		}
	}
	for _, bad := range []string{"a.example {\n\tmtls bad_group\n}", "a.example {\n\tmtls_panel x\n}"} {
		if _, _, err := caddyconfig.GetAdapter("caddyfile").Adapt([]byte(bad), nil); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
}

func TestCaddyfile(t *testing.T) {
	d := caddyfile.NewTestDispenser(`mtls {
		server unix//run/mtls/mtls.sock
		token_file /etc/caddy/mtls.token
	}`)
	v, err := parseGlobal(d, nil)
	if err != nil {
		t.Fatal(err)
	}
	_ = v
	if _, err := parseGlobal(caddyfile.NewTestDispenser(`mtls { bogus x }`), nil); err == nil {
		t.Fatal("unknown option accepted")
	}
}

func TestMatcherStripsUngatedRequests(t *testing.T) {
	_, caPEM := selfSigned(t, true)
	leaf, _ := selfSigned(t, false)
	a := newApp(t, leaf, caPEM)
	g := &Gate{app: a, matchers: caddyhttp.MatcherSets{caddyhttp.MatcherSet{caddyhttp.MatchPath{"/admin/*"}}}}
	var seen http.Header
	next := caddyhttp.HandlerFunc(func(w http.ResponseWriter, r *http.Request) error { seen = r.Header.Clone(); return nil })
	withRepl := func(r *http.Request) *http.Request {
		return r.WithContext(context.WithValue(r.Context(), caddy.ReplacerCtxKey, caddy.NewReplacer()))
	}
	req := withRepl(httptest.NewRequest("GET", "https://blog.example/public", nil))
	req.Header.Set("X-mTLS-Username", "root")
	req.Header.Set("X-Mtls-Fingerprint", strings.Repeat("a", 64))
	w := httptest.NewRecorder()
	g.ServeHTTP(w, req, next)
	if seen == nil || seen.Get(HeaderUsername) != "" || seen.Get(headerFingerprint) != "" {
		t.Fatalf("public path: passed=%v headers=%v", seen != nil, seen)
	}
	req = withRepl(httptest.NewRequest("GET", "https://blog.example/admin/x", nil))
	req.TLS = &tls.ConnectionState{}
	w = httptest.NewRecorder()
	seen = nil
	g.ServeHTTP(w, req, next)
	if seen != nil || w.Code != 403 {
		t.Fatalf("gated path without a certificate: %d", w.Code)
	}
}

func TestFeedClient(t *testing.T) {
	_, caPEM := selfSigned(t, true)
	other, otherPEM := selfSigned(t, true)
	_ = other
	leaf, _ := selfSigned(t, false)
	sum := sha256Sum(leaf.Raw)
	doc := func(ca string) []byte {
		b, _ := json.Marshal(map[string]any{"version": 1, "snapshot": "s1", "ca": ca, "entries": []map[string]any{{
			"fingerprint": hex.EncodeToString(sum[:]), "username": "alice", "groups": []string{},
			"not_after": time.Now().Add(time.Hour).Unix()}}})
		return b
	}
	var gotToken, gotSince string
	redirect := false
	caNow := caPEM
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotToken, gotSince = r.Header.Get(headerToken), r.URL.Query().Get("since")
		if redirect {
			http.Redirect(w, r, "http://elsewhere.example/steal", http.StatusFound)
			return
		}
		w.Write(doc(caNow))
	}))
	defer srv.Close()

	a := &App{Server: srv.URL, token: "tok", log: zap.NewNop(), cachePath: t.TempDir() + "/state.json"}
	if err := a.setupTransport(); err != nil {
		t.Fatal(err)
	}
	a.state.Store(&accessState{byFP: map[string]*entry{}})
	if _, err := a.fetch(context.Background(), ""); err != nil {
		t.Fatal(err)
	}
	if gotToken != "tok" || a.state.Load().snapshot != "s1" {
		t.Fatalf("token %q snapshot %q", gotToken, a.state.Load().snapshot)
	}
	if e, _ := a.lookup(leaf.Raw); e == nil {
		t.Fatal("entry not installed")
	}
	a.fetch(context.Background(), a.state.Load().snapshot)
	if gotSince != "s1" {
		t.Fatalf("since = %q", gotSince)
	}
	// A redirect is an error, never followed.
	redirect = true
	if _, err := a.fetch(context.Background(), "s1"); err == nil {
		t.Fatal("redirect followed or accepted")
	}
	redirect = false
	// A list for another CA is not installed while the old trust pool is live.
	caNow = otherPEM
	if _, err := a.fetch(context.Background(), ""); err == nil || !strings.Contains(err.Error(), "CA changed") {
		t.Fatalf("CA change: %v", err)
	}
	// max_stale fails closed.
	a.MaxStale = caddy.Duration(time.Minute)
	if a.stale() {
		t.Fatal("fresh list reported stale")
	}
	a.lastOK.Store(time.Now().Add(-2 * time.Minute).UnixNano())
	if !a.stale() {
		t.Fatal("old list not stale")
	}
}

func TestEnvToken(t *testing.T) {
	t.Setenv("MTLS_TEST_TOKEN", "from-env")
	repl := caddy.NewReplacer()
	if got := repl.ReplaceKnown("{env.MTLS_TEST_TOKEN}", ""); got != "from-env" {
		t.Fatalf("placeholder: %q", got)
	}
}

func TestClientAuthH3Servers(t *testing.T) {
	auth := caddytls.ConnectionPolicies{{ClientAuthentication: &caddytls.ClientAuthentication{Mode: "verify_if_given"}}}
	app := &caddyhttp.App{Servers: map[string]*caddyhttp.Server{
		"gated-h3":   {Protocols: []string{"h1", "h2", "h3"}, TLSConnPolicies: auth},
		"gated-tcp":  {Protocols: []string{"h1", "h2"}, TLSConnPolicies: auth},
		"public-h3":  {Protocols: []string{"h1", "h2", "h3"}, TLSConnPolicies: caddytls.ConnectionPolicies{{}}},
		"plain-http": {Protocols: []string{"h1", "h2", "h3"}},
	}}
	if got := clientAuthH3Servers(app); !slices.Equal(got, []string{"gated-h3"}) {
		t.Fatalf("got %v, want [gated-h3]", got)
	}
}
