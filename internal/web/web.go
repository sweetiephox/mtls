// Package web serves the panel: a static Next.js export embedded in the binary.
//
// Next inlines small bootstrap scripts into every page. Instead of allowing inline
// scripts wholesale, the handler hashes each page's inline scripts once at startup and
// sends a Content-Security-Policy that allows exactly those.
package web

import (
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/base64"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"regexp"
	"strings"
)

//go:embed all:dist
var dist embed.FS

type page struct {
	body []byte
	csp  string
	mime string
}

// Handler serves the embedded export.
type Handler struct {
	files map[string]page
}

var inlineScript = regexp.MustCompile(`(?s)<script\b([^>]*)>(.*?)</script>`)

// New loads every embedded file into memory.
func New() (*Handler, error) {
	root, err := fs.Sub(dist, "dist")
	if err != nil {
		return nil, err
	}
	h := &Handler{files: map[string]page{}}
	err = fs.WalkDir(root, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || path.Base(p) == ".keep" {
			return err
		}
		b, err := fs.ReadFile(root, p)
		if err != nil {
			return err
		}
		pg := page{body: b, mime: mime.TypeByExtension(path.Ext(p))}
		if pg.mime == "" {
			pg.mime = "application/octet-stream"
		}
		if strings.HasSuffix(p, ".html") {
			pg.csp = csp(b)
		}
		h.files["/"+p] = pg
		return nil
	})
	if _, ok := h.files["/index.html"]; !ok && err == nil {
		// Built without `make ui`: say so instead of serving 404s.
		body := []byte("<!doctype html><meta charset=utf-8><title>mtls</title><p>The panel was not built into this binary. Build it with <code>make build</code> (see the README).</p>\n")
		h.files["/index.html"] = page{body: body, mime: "text/html; charset=utf-8", csp: csp(body)}
	}
	return h, err
}

func csp(html []byte) string {
	hashes := []string{}
	for _, m := range inlineScript.FindAllSubmatch(html, -1) {
		if bytes.Contains(m[1], []byte("src=")) {
			continue
		}
		sum := sha256.Sum256(m[2])
		hashes = append(hashes, "'sha256-"+base64.StdEncoding.EncodeToString(sum[:])+"'")
	}
	return "default-src 'self'; script-src 'self' " + strings.Join(hashes, " ") +
		"; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'" +
		"; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	p := path.Clean("/" + r.URL.Path)
	pg, ok := h.files[p]
	if !ok {
		pg, ok = h.files[strings.TrimSuffix(p, "/")+"/index.html"]
	}
	if !ok {
		pg, ok = h.files[p+".html"]
	}
	code := http.StatusOK
	if !ok {
		if pg, ok = h.files["/404.html"]; !ok {
			pg = h.files["/index.html"] // no export: the "not built" page
		}
		code = http.StatusNotFound
	}
	hd := w.Header()
	hd.Set("Content-Type", pg.mime)
	hd.Set("X-Content-Type-Options", "nosniff")
	hd.Set("Referrer-Policy", "no-referrer")
	hd.Set("X-Frame-Options", "DENY")
	hd.Set("Cross-Origin-Opener-Policy", "same-origin")
	if pg.csp != "" {
		hd.Set("Content-Security-Policy", pg.csp)
		hd.Set("Cache-Control", "no-cache")
	} else if strings.HasPrefix(p, "/_next/static/") {
		hd.Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	w.WriteHeader(code)
	if r.Method == http.MethodGet {
		w.Write(pg.body)
	}
}
