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
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/sweetiephox/mtls/internal/ca"
	"github.com/sweetiephox/mtls/internal/names"
	"github.com/sweetiephox/mtls/internal/store"
)

// Header names shared with the Caddy plugin. The token and the fingerprint only ever
// travel from the plugin to this server; the plugin strips them from client requests.
const (
	HeaderToken       = "X-Mtls-Proxy-Token"
	HeaderFingerprint = "X-Mtls-Fingerprint"
	HeaderUsername    = "X-Mtls-Username"
	HeaderGroups      = "X-Mtls-Groups"
)

const (
	maxBody     = 64 << 10
	longPollMax = 25 * time.Second
	defaultDays = 365
	// MaxFeed is the largest access list the plugin accepts; the server refuses to
	// publish a bigger one rather than have every Caddy silently keep an old list.
	MaxFeed = 32 << 20
	// recompute is how often the snapshot is rebuilt even without a version change
	// (certificates expire; a database can be replaced under the same version).
	recompute = 10 * time.Second
)

// Server serves the panel, its API and the access-list feed.
type Server struct {
	Store *store.Store
	CA    *ca.CA
	Token string
	UI    http.Handler
	Log   *slog.Logger

	mu       sync.Mutex
	version  int64
	snapshot string // content hash of the published access list
	feed     []byte // the published access list (JSON)
	feedErr  error  // why the last rebuild failed, if it did
	built    time.Time
	lastPoll time.Time     // when Caddy last asked for the feed
	changed  chan struct{} // closed and replaced whenever the snapshot changes
	stopping chan struct{}
}

// Handler returns the server's root handler.
func (s *Server) Handler() http.Handler {
	if s.Log == nil {
		s.Log = slog.Default()
	}
	s.changed = make(chan struct{})
	s.stopping = make(chan struct{})

	api := http.NewServeMux()
	api.HandleFunc("GET /api/me", s.me)
	api.HandleFunc("GET /api/overview", s.sudo(s.overview))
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
	root.HandleFunc("GET /readyz", s.ready)
	root.Handle("GET /caddy/v1/state", s.tokenOnly(feedOnly(http.HandlerFunc(s.state))))
	root.Handle("/", s.tokenOnly(s.identified(panel)))
	return root
}

// Watch keeps the published access list current: it rebuilds it when the store's
// version moves (changes may come from the CLI, another process) and every few seconds
// anyway, and wakes long-poll waiters when its content changes. It returns when ctx is
// done, after releasing every waiter.
func (s *Server) Watch(ctx context.Context) {
	t := time.NewTicker(time.Second)
	defer t.Stop()
	for {
		s.refresh(ctx)
		select {
		case <-ctx.Done():
			close(s.stopping)
			return
		case <-t.C:
		}
	}
}

func (s *Server) refresh(ctx context.Context) {
	v, err := s.Store.Version(ctx)
	if err != nil {
		s.setErr(ctx, err)
		return
	}
	s.mu.Lock()
	due := v != s.version || s.feed == nil || s.feedErr != nil || time.Since(s.built) >= recompute
	s.mu.Unlock()
	if !due {
		return
	}
	ver, entries, err := s.Store.Access(ctx)
	if err != nil {
		s.setErr(ctx, err)
		return
	}
	st := State{Version: ver, CA: string(s.CA.PEM), Entries: entries}
	st.Snapshot = Snapshot(st.CA, entries)
	body, err := json.Marshal(st)
	if err == nil && len(body) > MaxFeed {
		err = fmt.Errorf("the access list is %d bytes, over the %d the plugin accepts", len(body), MaxFeed)
	}
	if err != nil {
		s.setErr(ctx, err)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.version, s.built, s.feedErr = ver, time.Now(), nil
	if st.Snapshot != s.snapshot {
		s.snapshot, s.feed = st.Snapshot, body
		close(s.changed)
		s.changed = make(chan struct{})
	}
}

func (s *Server) setErr(ctx context.Context, err error) {
	if ctx.Err() != nil {
		return
	}
	s.mu.Lock()
	first := s.feedErr == nil
	s.feedErr = err
	s.mu.Unlock()
	if first {
		s.Log.Error("cannot build the access list; the feed answers 503 until it can", "err", err)
	}
}

// Snapshot identifies an access list by its content, so a restored or replaced
// database with the same version counter still reads as a change.
func Snapshot(ca string, entries []store.AccessEntry) string {
	h := sha256.New()
	io.WriteString(h, ca)
	for _, e := range entries {
		fmt.Fprintf(h, "\n%s %s %s %d", e.Fingerprint, e.Username, strings.Join(e.Groups, ","), e.NotAfter)
	}
	return hex.EncodeToString(h.Sum(nil))
}

func (s *Server) ready(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	err := s.feedErr
	s.mu.Unlock()
	if err == nil {
		_, err = s.Store.Version(r.Context())
	}
	if err != nil {
		writeErr(w, http.StatusServiceUnavailable, "not ready")
		return
	}
	io.WriteString(w, "ready\n")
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

// identified resolves the caller from the certificate fingerprint the plugin forwards:
// the certificate must be live in the database right now, whatever Caddy's copy of the
// list still says, and the user is its current owner.
func (s *Server) identified(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fp := strings.ToLower(r.Header.Get(HeaderFingerprint))
		if !fingerprintRe.MatchString(fp) {
			writeErr(w, http.StatusForbidden, "no client identity")
			return
		}
		u, err := s.Store.UserByFingerprint(r.Context(), fp)
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				writeErr(w, http.StatusForbidden, "this certificate is not (or no longer) valid")
				return
			}
			s.fail(w, err)
			return
		}
		ctx := context.WithValue(r.Context(), ctxKey{}, identity{u, fp})
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

var fingerprintRe = regexp.MustCompile(`^[0-9a-f]{64}$`)

type identity struct {
	user        store.User
	fingerprint string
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

func caller(r *http.Request) store.User { return r.Context().Value(ctxKey{}).(identity).user }

// actor is who the store records and re-authorizes in the change's transaction.
func actor(r *http.Request) store.Actor {
	id := r.Context().Value(ctxKey{}).(identity)
	return store.Actor{Name: id.user.Name, Fingerprint: id.fingerprint}
}

// --- the Caddy feed ---

// State is what the Caddy plugin receives.
type State struct {
	Version  int64               `json:"version"`
	Snapshot string              `json:"snapshot"`
	CA       string              `json:"ca"`
	Entries  []store.AccessEntry `json:"entries"`
}

// state answers at once when the caller's snapshot (?since=) is not the current one,
// otherwise waits up to 25 s for a change and answers 204 if none came. It answers 503
// while the access list can't be built, so Caddy keeps its last good copy and logs it.
func (s *Server) state(w http.ResponseWriter, r *http.Request) {
	since := r.URL.Query().Get("since")
	for {
		s.mu.Lock()
		s.lastPoll = time.Now()
		snap, body, ferr, changed := s.snapshot, s.feed, s.feedErr, s.changed
		s.mu.Unlock()
		if ferr != nil || body == nil {
			writeErr(w, http.StatusServiceUnavailable, "the access list is unavailable")
			return
		}
		if snap != since {
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Cache-Control", "no-store")
			w.Write(body)
			return
		}
		select {
		case <-changed:
		case <-time.After(longPollMax):
			w.WriteHeader(http.StatusNoContent)
			return
		case <-s.stopping:
			w.WriteHeader(http.StatusNoContent)
			return
		case <-r.Context().Done():
			return
		}
	}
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

type overviewResponse struct {
	store.Counts
	FeedLastPollAt *time.Time `json:"feed_last_poll_at"`
}

func (s *Server) overview(w http.ResponseWriter, r *http.Request) {
	c, err := s.Store.Counts(r.Context())
	if err != nil {
		s.fail(w, err)
		return
	}
	out := overviewResponse{Counts: c}
	s.mu.Lock()
	if !s.lastPoll.IsZero() {
		t := s.lastPoll.UTC()
		out.FeedLastPollAt = &t
	}
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, out)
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
	u, err := s.Store.AddUser(r.Context(), actor(r), b.Name, b.Groups)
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
		Groups   *[]string `json:"groups"`
		Revision *int64    `json:"revision"`
	}
	if !readJSON(w, r, &b) {
		return
	}
	if b.Groups == nil {
		writeErr(w, http.StatusBadRequest, "groups must be an array ([] to clear)")
		return
	}
	u, err := s.Store.SetGroups(r.Context(), actor(r), r.PathValue("name"), *b.Groups, b.Revision)
	if err != nil {
		s.fail(w, err)
		return
	}
	s.refresh(r.Context())
	writeJSON(w, http.StatusOK, u)
}

func (s *Server) deleteUser(w http.ResponseWriter, r *http.Request) {
	if err := s.Store.DeleteUser(r.Context(), actor(r), r.PathValue("name")); err != nil {
		s.fail(w, err)
		return
	}
	s.refresh(r.Context())
	w.WriteHeader(http.StatusNoContent)
}

type issueBody struct {
	Label  string  `json:"label"`
	Days   int     `json:"days"`
	CSR    *string `json:"csr"` // present (even empty) means: sign this CSR
	Modern bool    `json:"modern"`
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
	var csr []byte
	if b.CSR != nil {
		csr = []byte(*b.CSR)
	}
	res, err := Issue(r.Context(), s.Store, s.CA, actor(r), r.PathValue("name"), b.Label, b.Days, b.CSR != nil, csr, b.Modern)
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
	var empty struct{}
	if !readJSON(w, r, &empty) { // exactly {}
		return
	}
	c, err := s.Store.RevokeCert(r.Context(), actor(r), r.PathValue("serial"))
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
	before, _ := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
	entries, err := s.Store.Audit(r.Context(), limit, before)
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
	if _, err := dec.Token(); err != io.EOF {
		writeErr(w, http.StatusBadRequest, "invalid JSON body: one JSON value expected")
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
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, err.Error())
	case errors.Is(err, store.ErrStale):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error(), "code": "stale"})
	case errors.Is(err, store.ErrExists), errors.Is(err, store.ErrRule):
		writeErr(w, http.StatusConflict, err.Error())
	case errors.Is(err, names.ErrInvalid), errors.Is(err, ErrBadRequest):
		writeErr(w, http.StatusBadRequest, err.Error())
	default:
		s.Log.Error("request failed", "err", err)
		writeErr(w, http.StatusInternalServerError, "internal error")
	}
}
