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
	"strings"
	"testing"
	"time"

	"github.com/caddyserver/caddy/v2"
	"github.com/caddyserver/caddy/v2/caddyconfig"
	"github.com/caddyserver/caddy/v2/caddyconfig/caddyfile"
	"github.com/caddyserver/caddy/v2/modules/caddyhttp"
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
		`"groups":["editors","Ops"],"handler":"mtls"`,
		`"path":["/admin/*"]`,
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
