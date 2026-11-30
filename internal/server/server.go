// Package server is the HTTP side of mtls: the admin panel and its API, and the
// access-list feed the Caddy plugin follows.
//
// It is meant to sit behind Caddy and nothing else. Every request must carry the Caddy
// token (X-Mtls-Proxy-Token), which only the plugin has; panel requests also carry the
// identity the plugin derived from the client certificate (X-Mtls-Username). The user's
// groups are always read from the database, never from a header.
package server

import (
	"context"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/sweetiephox/mtls/internal/ca"
	"github.com/sweetiephox/mtls/internal/names"
	"github.com/sweetiephox/mtls/internal/store"
)

// Header names shared with the Caddy plugin.
const (
	HeaderToken    = "X-Mtls-Proxy-Token"
	HeaderUsername = "X-Mtls-Username"
	HeaderGroups   = "X-Mtls-Groups"
)

const (
	maxBody     = 64 << 10
	longPollMax = 25 * time.Second
	defaultDays = 365
)

// Server serves the panel, its API and the access-list feed.
type Server struct {
	Store *store.Store
	CA    *ca.CA
	Token string
	UI    http.Handler
	Log   *slog.Logger

	mu      sync.Mutex
	version int64
	changed chan struct{} // closed and replaced on every version change
}

// Handler returns the server's root handler.
func (s *Server) Handler() http.Handler {
	if s.Log == nil {
		s.Log = slog.Default()
	}
	s.changed = make(chan struct{})

	api := http.NewServeMux()
	api.HandleFunc("GET /api/me", s.me)
	api.HandleFunc("GET /api/users", s.sudo(s.listUsers))
	api.HandleFunc("POST /api/users", s.sudo(s.addUser))
	api.HandleFunc("GET /api/users/{name}", s.sudo(s.getUser))
	api.HandleFunc("PUT /api/users/{name}/groups", s.sudo(s.setGroups))
	api.HandleFunc("DELETE /api/users/{name}", s.sudo(s.deleteUser))
	api.HandleFunc("POST /api/users/{name}/certs", s.sudo(s.issueCert))
	api.HandleFunc("GET /api/certs", s.sudo(s.listCerts))
	api.HandleFunc("GET /api/certs/{serial}", s.sudo(s.getCert))
	api.HandleFunc("POST /api/certs/{serial}/revoke", s.sudo(s.revokeCert))
	api.HandleFunc("GET /api/groups", s.sudo(s.listGroups))
	api.HandleFunc("GET /api/audit", s.sudo(s.audit))
	api.HandleFunc("GET /api/ca", s.sudo(s.caInfo))
	api.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeErr(w, http.StatusNotFound, "no such endpoint")
	})

	// Client certificates are ambient credentials, like cookies: refuse cross-site
	// writes (Sec-Fetch-Site / Origin) on top of requiring a JSON body.
	csrf := http.NewCrossOriginProtection()
	panel := http.NewServeMux()
	panel.Handle("/api/", csrf.Handler(api))
	if s.UI != nil {
		panel.Handle("/", s.UI)
	}

	root := http.NewServeMux()
	root.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "ok\n") })
	root.Handle("GET /caddy/v1/state", s.tokenOnly(feedOnly(http.HandlerFunc(s.state))))
	root.Handle("/", s.tokenOnly(s.identified(panel)))
	return root
}

// Watch polls the store's version (changes may come from the CLI, another process)
// and wakes long-poll waiters. It returns when ctx is done.
func (s *Server) Watch(ctx context.Context) {
	t := time.NewTicker(time.Second)
	defer t.Stop()
	for {
		s.refresh(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

func (s *Server) refresh(ctx context.Context) {
	v, err := s.Store.Version(ctx)
	if err != nil {
		if ctx.Err() == nil {
			s.Log.Error("reading version", "err", err)
		}
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if v != s.version {
		s.version = v
		close(s.changed)
		s.changed = make(chan struct{})
	}
}

func (s *Server) current() (int64, <-chan struct{}) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.version, s.changed
}

// --- middleware ---

func (s *Server) tokenOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got := r.Header.Get(HeaderToken)
		if got == "" || subtle.ConstantTimeCompare([]byte(got), []byte(s.Token)) != 1 {
			writeErr(w, http.StatusUnauthorized, "this server only answers the mtls Caddy plugin")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// feedOnly keeps the access list away from the panel site: the plugin's panel proxy also
// carries the token, but always with a user identity, which the feed never has.
func feedOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get(HeaderUsername) != "" {
			writeErr(w, http.StatusNotFound, "no such endpoint")
			return
		}
		next.ServeHTTP(w, r)
	})
}

type ctxKey struct{}

func (s *Server) identified(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := r.Header.Get(HeaderUsername)
		if !names.Valid(name) {
			writeErr(w, http.StatusForbidden, "no client identity")
			return
		}
		u, err := s.Store.User(r.Context(), name)
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				writeErr(w, http.StatusForbidden, "unknown user")
				return
			}
			s.fail(w, err)
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, u)))
	})
}

func (s *Server) sudo(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !names.HasGroup(caller(r).Groups, names.Sudo) {
			writeErr(w, http.StatusForbidden, "only members of the sudo group may do this")
			return
		}
		next(w, r)
	}
}

func caller(r *http.Request) store.User { return r.Context().Value(ctxKey{}).(store.User) }

// --- the Caddy feed ---

// State is what the Caddy plugin receives.
type State struct {
	Version int64               `json:"version"`
	CA      string              `json:"ca"`
	Entries []store.AccessEntry `json:"entries"`
}

// state answers at once when the caller's version (?since=) is stale, otherwise waits
// up to 25 s for a change and answers 204 if none came.
func (s *Server) state(w http.ResponseWriter, r *http.Request) {
	since, err := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
	if err != nil {
		since = -1
	}
	v, changed := s.current()
	if v == since {
		select {
		case <-changed:
		case <-time.After(longPollMax):
			w.WriteHeader(http.StatusNoContent)
			return
		case <-r.Context().Done():
			return
		}
	}
	ver, entries, err := s.Store.Access(r.Context())
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, State{Version: ver, CA: string(s.CA.PEM), Entries: entries})
}

// --- the panel API ---

type meResponse struct {
	Username string   `json:"username"`
	Groups   []string `json:"groups"`
	Sudo     bool     `json:"sudo"`
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	u := caller(r)
	writeJSON(w, http.StatusOK, meResponse{u.Name, u.Groups, names.HasGroup(u.Groups, names.Sudo)})
}

func (s *Server) listUsers(w http.ResponseWriter, r *http.Request) {
	users, err := s.Store.Users(r.Context())
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, users)
}

type userBody struct {
	Name   string   `json:"name"`
	Groups []string `json:"groups"`
}

func (s *Server) addUser(w http.ResponseWriter, r *http.Request) {
	var b userBody
	if !readJSON(w, r, &b) {
		return
	}
	u, err := s.Store.AddUser(r.Context(), caller(r).Name, b.Name, b.Groups)
	if err != nil {
		s.fail(w, err)
		return
	}
	s.refresh(r.Context())
	writeJSON(w, http.StatusCreated, u)
}

type userDetail struct {
	store.User
	Certs []store.Cert `json:"certs"`
}

func (s *Server) getUser(w http.ResponseWriter, r *http.Request) {
	u, err := s.Store.User(r.Context(), r.PathValue("name"))
	if err != nil {
		s.fail(w, err)
		return
	}
	certs, err := s.Store.Certs(r.Context(), u.Name)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, userDetail{u, certs})
}

func (s *Server) setGroups(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Groups []string `json:"groups"`
	}
	if !readJSON(w, r, &b) {
		return
	}
	u, err := s.Store.SetGroups(r.Context(), caller(r).Name, r.PathValue("name"), b.Groups)
	if err != nil {
		s.fail(w, err)
		return
	}
	s.refresh(r.Context())
	writeJSON(w, http.StatusOK, u)
}

func (s *Server) deleteUser(w http.ResponseWriter, r *http.Request) {
	if err := s.Store.DeleteUser(r.Context(), caller(r).Name, r.PathValue("name")); err != nil {
		s.fail(w, err)
		return
	}
	s.refresh(r.Context())
	w.WriteHeader(http.StatusNoContent)
}

type issueBody struct {
	Label  string `json:"label"`
	Days   int    `json:"days"`
	CSR    string `json:"csr"`
	Modern bool   `json:"modern"`
}

type issueResponse struct {
	Cert     store.Cert `json:"cert"`
	P12      string     `json:"p12,omitempty"` // base64
	Password string     `json:"password,omitempty"`
	Filename string     `json:"filename"`
}

func (s *Server) issueCert(w http.ResponseWriter, r *http.Request) {
	var b issueBody
	if !readJSON(w, r, &b) {
		return
	}
	res, err := Issue(r.Context(), s.Store, s.CA, caller(r).Name, r.PathValue("name"), b.Label, b.Days, []byte(b.CSR), b.Modern)
	if err != nil {
		s.fail(w, err)
		return
	}
	s.refresh(r.Context())
	out := issueResponse{Cert: res.Cert, Password: res.Password, Filename: res.Filename}
	if res.P12 != nil {
		out.P12 = base64.StdEncoding.EncodeToString(res.P12)
	}
	writeJSON(w, http.StatusCreated, out)
}

func (s *Server) listCerts(w http.ResponseWriter, r *http.Request) {
	certs, err := s.Store.Certs(r.Context(), r.URL.Query().Get("user"))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, certs)
}

func (s *Server) getCert(w http.ResponseWriter, r *http.Request) {
	c, err := s.Store.Cert(r.Context(), r.PathValue("serial"))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *Server) revokeCert(w http.ResponseWriter, r *http.Request) {
	if !requireJSON(w, r) {
		return
	}
	c, err := s.Store.RevokeCert(r.Context(), caller(r).Name, r.PathValue("serial"))
	if err != nil {
		s.fail(w, err)
		return
	}
	s.refresh(r.Context())
	writeJSON(w, http.StatusOK, c)
}

type group struct {
	Name    string   `json:"name"`
	Members []string `json:"members"`
}

func (s *Server) listGroups(w http.ResponseWriter, r *http.Request) {
	users, err := s.Store.Users(r.Context())
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, Groups(users))
}

// Groups derives the group list from the users' groups (groups exist only through
// their members).
func Groups(users []store.User) []group {
	idx := map[string]int{}
	out := []group{}
	for _, u := range users {
		for _, g := range u.Groups {
			k := strings.ToLower(g)
			i, ok := idx[k]
			if !ok {
				i = len(out)
				idx[k] = i
				out = append(out, group{Name: g})
			}
			out[i].Members = append(out[i].Members, u.Name)
		}
	}
	sortGroups(out)
	return out
}

func (s *Server) audit(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	entries, err := s.Store.Audit(r.Context(), limit)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, entries)
}

func (s *Server) caInfo(w http.ResponseWriter, r *http.Request) {
	c := s.CA.Cert
	writeJSON(w, http.StatusOK, map[string]any{
		"subject":     c.Subject.CommonName,
		"not_before":  c.NotBefore.UTC(),
		"not_after":   c.NotAfter.UTC(),
		"fingerprint": ca.Fingerprint(c.Raw),
		"pem":         string(s.CA.PEM),
	})
}

// --- helpers ---

func requireJSON(w http.ResponseWriter, r *http.Request) bool {
	ct := r.Header.Get("Content-Type")
	if i := strings.IndexByte(ct, ';'); i >= 0 {
		ct = ct[:i]
	}
	if !strings.EqualFold(strings.TrimSpace(ct), "application/json") {
		writeErr(w, http.StatusUnsupportedMediaType, "send application/json")
		return false
	}
	return true
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	if !requireJSON(w, r) {
		return false
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON body: "+err.Error())
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

func (s *Server) fail(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, err.Error())
	case errors.Is(err, store.ErrExists), errors.Is(err, store.ErrRule):
		writeErr(w, http.StatusConflict, err.Error())
	case errors.Is(err, names.ErrInvalid), errors.Is(err, ErrBadRequest):
		writeErr(w, http.StatusBadRequest, err.Error())
	default:
		s.Log.Error("request failed", "err", err)
		writeErr(w, http.StatusInternalServerError, "internal error")
	}
}
