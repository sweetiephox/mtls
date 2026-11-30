package mtls

import (
	"crypto/x509"
	"errors"
	"fmt"
	"net/http"
	"net/http/httputil"
	"path"
	"strings"

	"github.com/caddyserver/caddy/v2"
	"github.com/caddyserver/caddy/v2/modules/caddyhttp"
	"github.com/caddyserver/caddy/v2/modules/caddytls"
	"go.uber.org/zap"
)

func init() {
	caddy.RegisterModule(Gate{})
	caddy.RegisterModule(Panel{})
	caddy.RegisterModule(CAPool{})
}

// Gate lets through only requests made with a known client certificate (and, when
// Groups is set, whose user is in at least one of them), and tells the next handler
// who it is.
type Gate struct {
	// Groups, when not empty, requires membership in at least one of them.
	Groups []string `json:"groups,omitempty"`

	app *App
	log *zap.Logger
}

// CaddyModule returns the Caddy module information.
func (Gate) CaddyModule() caddy.ModuleInfo {
	return caddy.ModuleInfo{ID: "http.handlers.mtls", New: func() caddy.Module { return new(Gate) }}
}

// Provision finds the mtls app.
func (g *Gate) Provision(ctx caddy.Context) error {
	g.log = ctx.Logger()
	for _, grp := range g.Groups {
		if !nameRe.MatchString(grp) {
			return fmt.Errorf("mtls: invalid group name %q", grp)
		}
	}
	app, err := mtlsApp(ctx)
	g.app = app
	return err
}

func mtlsApp(ctx caddy.Context) (*App, error) {
	a, err := ctx.AppIfConfigured("mtls")
	if errors.Is(err, caddy.ErrNotConfigured) {
		return nil, errors.New("mtls: add the global option `mtls { server ...; token_file ... }`")
	}
	if err != nil {
		return nil, err
	}
	return a.(*App), nil
}

// identify strips any identity headers the client sent and returns the user behind the
// connection's client certificate. It writes the refusal itself.
func identify(app *App, w http.ResponseWriter, r *http.Request) *entry {
	for _, h := range []string{HeaderUsername, HeaderGroups, headerToken} {
		r.Header.Del(h)
	}
	if r.TLS == nil {
		refuse(w, http.StatusForbidden, "this site needs HTTPS with a client certificate")
		return nil
	}
	if len(r.TLS.PeerCertificates) == 0 {
		refuse(w, http.StatusForbidden, "this site needs a client certificate; none was presented")
		return nil
	}
	e := app.lookup(r.TLS.PeerCertificates[0].Raw)
	if e == nil {
		refuse(w, http.StatusForbidden, "this client certificate is not (or no longer) allowed")
		return nil
	}
	if repl, ok := r.Context().Value(caddy.ReplacerCtxKey).(*caddy.Replacer); ok {
		repl.Set("mtls.username", e.Username)
		repl.Set("mtls.groups", e.Header)
		repl.Set("http.auth.user.id", e.Username) // shows up as user_id in access logs
	}
	return e
}

func refuse(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(code)
	fmt.Fprintln(w, msg)
}

// ServeHTTP implements caddyhttp.MiddlewareHandler.
func (g *Gate) ServeHTTP(w http.ResponseWriter, r *http.Request, next caddyhttp.Handler) error {
	e := identify(g.app, w, r)
	if e == nil {
		return nil
	}
	if len(g.Groups) > 0 && !anyGroup(e.Groups, g.Groups) {
		refuse(w, http.StatusForbidden, fmt.Sprintf("%s is not in any of the groups this site requires", e.Username))
		return nil
	}
	r.Header.Set(HeaderUsername, e.Username)
	r.Header.Set(HeaderGroups, e.Header)
	return next.ServeHTTP(w, r)
}

func anyGroup(have, want []string) bool {
	for _, h := range have {
		for _, w := range want {
			if strings.EqualFold(h, w) {
				return true
			}
		}
	}
	return false
}

// Panel serves the mtls admin panel: it identifies the client like Gate and proxies to
// the mtls server with the Caddy token, which no other site ever receives.
type Panel struct {
	app   *App
	proxy *httputil.ReverseProxy
}

// CaddyModule returns the Caddy module information.
func (Panel) CaddyModule() caddy.ModuleInfo {
	return caddy.ModuleInfo{ID: "http.handlers.mtls_panel", New: func() caddy.Module { return new(Panel) }}
}

// Provision sets up the proxy to the mtls server.
func (p *Panel) Provision(ctx caddy.Context) error {
	app, err := mtlsApp(ctx)
	if err != nil {
		return err
	}
	p.app = app
	log := ctx.Logger()
	p.proxy = &httputil.ReverseProxy{
		Transport: app.transport,
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(app.base)
			pr.Out.Host = pr.In.Host // the server's cross-origin check compares Origin with Host
			pr.Out.Header.Set(headerToken, app.token)
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			log.Error("mtls panel: server unreachable", zap.Error(err))
			refuse(w, http.StatusBadGateway, "the mtls server is unreachable")
		},
	}
	return nil
}

// ServeHTTP implements caddyhttp.MiddlewareHandler. It never calls next.
func (p *Panel) ServeHTTP(w http.ResponseWriter, r *http.Request, _ caddyhttp.Handler) error {
	e := identify(p.app, w, r)
	if e == nil {
		return nil
	}
	// The feed is for the plugin itself; the server refuses it too.
	if strings.HasPrefix(path.Clean("/"+r.URL.Path), "/caddy/") {
		refuse(w, http.StatusNotFound, "not found")
		return nil
	}
	r.Header.Set(HeaderUsername, e.Username)
	r.Header.Set(HeaderGroups, e.Header)
	p.proxy.ServeHTTP(w, r)
	return nil
}

// CAPool is the TLS client-auth trust pool: the mtls CA.
type CAPool struct{ pool *x509.CertPool }

// CaddyModule returns the Caddy module information.
func (CAPool) CaddyModule() caddy.ModuleInfo {
	return caddy.ModuleInfo{ID: "tls.ca_pool.source.mtls", New: func() caddy.Module { return new(CAPool) }}
}

// Provision takes the CA from the mtls app.
func (c *CAPool) Provision(ctx caddy.Context) error {
	app, err := mtlsApp(ctx)
	if err != nil {
		return err
	}
	c.pool = app.caPool
	return nil
}

// CertPool implements caddytls.CA.
func (c CAPool) CertPool() *x509.CertPool { return c.pool }

var (
	_ caddyhttp.MiddlewareHandler = (*Gate)(nil)
	_ caddyhttp.MiddlewareHandler = (*Panel)(nil)
	_ caddytls.CA                 = (*CAPool)(nil)
)
