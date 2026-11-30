package mtls

import (
	"encoding/json"

	"github.com/caddyserver/caddy/v2"
	"github.com/caddyserver/caddy/v2/caddyconfig"
	"github.com/caddyserver/caddy/v2/caddyconfig/caddyfile"
	"github.com/caddyserver/caddy/v2/caddyconfig/httpcaddyfile"
	"github.com/caddyserver/caddy/v2/modules/caddyhttp"
	"github.com/caddyserver/caddy/v2/modules/caddytls"
)

func init() {
	httpcaddyfile.RegisterGlobalOption("mtls", parseGlobal)
	httpcaddyfile.RegisterDirective("mtls", parseGate)
	httpcaddyfile.RegisterDirectiveOrder("mtls", httpcaddyfile.Before, "map")
	httpcaddyfile.RegisterDirective("mtls_panel", parsePanel)
	httpcaddyfile.RegisterDirectiveOrder("mtls_panel", httpcaddyfile.Before, "reverse_proxy")
}

// parseGlobal parses
//
//	mtls {
//		server     <url | unix//path>
//		token      <token>
//		token_file <path>
//		ca_file    <path>
//		max_stale  <duration>
//	}
func parseGlobal(d *caddyfile.Dispenser, _ any) (any, error) {
	app := new(App)
	d.Next() // "mtls"
	if d.NextArg() {
		return nil, d.ArgErr()
	}
	for d.NextBlock(0) {
		var dst *string
		switch d.Val() {
		case "max_stale":
			if !d.NextArg() {
				return nil, d.ArgErr()
			}
			dur, err := caddy.ParseDuration(d.Val())
			if err != nil {
				return nil, d.Errf("mtls: max_stale: %v", err)
			}
			app.MaxStale = caddy.Duration(dur)
			if d.NextArg() {
				return nil, d.ArgErr()
			}
			continue
		case "server":
			dst = &app.Server
		case "token":
			dst = &app.Token
		case "token_file":
			dst = &app.TokenFile
		case "ca_file":
			dst = &app.CAFile
		default:
			return nil, d.Errf("mtls: unknown option %q", d.Val())
		}
		if !d.NextArg() {
			return nil, d.ArgErr()
		}
		*dst = d.Val()
		if d.NextArg() {
			return nil, d.ArgErr()
		}
	}
	return httpcaddyfile.App{Name: "mtls", Value: caddyconfig.JSON(app, nil)}, nil
}

// clientAuth is the TLS policy every opted-in site gets: ask for a client certificate
// and verify it against the mtls CA if one is given. Requests without one are refused
// by the handler with a readable message instead of a failed handshake.
func clientAuth() httpcaddyfile.ConfigValue {
	return httpcaddyfile.ConfigValue{
		Class: "tls.connection_policy",
		Value: &caddytls.ConnectionPolicy{
			ClientAuthentication: &caddytls.ClientAuthentication{
				CARaw: json.RawMessage(`{"provider":"mtls"}`),
				Mode:  "verify_if_given",
			},
		},
	}
}

// parseGate parses
//
//	mtls [<matcher>] [<group>...]
func parseGate(h httpcaddyfile.Helper) ([]httpcaddyfile.ConfigValue, error) {
	h.Next()                              // "mtls"
	matcher, err := h.ExtractMatcherSet() // strips the matcher token, then resets to the start
	if err != nil {
		return nil, err
	}
	h.Next() // "mtls" again
	g := new(Gate)
	g.Groups = append(g.Groups, h.RemainingArgs()...)
	for _, grp := range g.Groups {
		if !nameRe.MatchString(grp) {
			return nil, h.Errf("mtls: invalid group name %q", grp)
		}
	}
	if h.NextBlock(0) {
		return nil, h.Err("mtls takes no block")
	}
	if matcher != nil {
		// Keep the matcher inside the gate: the gate runs on every request of the site
		// and strips identity headers from the requests it doesn't gate.
		g.MatchersRaw = caddyhttp.RawMatcherSets{matcher}
	}
	vals := h.NewRoute(nil, g)
	return append(vals, clientAuth()), nil
}

// parsePanel parses
//
//	mtls_panel
func parsePanel(h httpcaddyfile.Helper) ([]httpcaddyfile.ConfigValue, error) {
	h.Next()
	if h.NextArg() || h.NextBlock(0) {
		return nil, h.ArgErr()
	}
	vals := h.NewRoute(caddy.ModuleMap(nil), new(Panel))
	return append(vals, clientAuth()), nil
}
