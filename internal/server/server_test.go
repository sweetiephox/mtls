package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/sweetiephox/mtls/internal/ca"
	"github.com/sweetiephox/mtls/internal/store"
)

const token = "mtls_test"

func setup(t *testing.T) (*Server, http.Handler) {
	t.Helper()
	dir := t.TempDir()
	c, err := ca.Create(dir, "Test CA", 30, "a long passphrase")
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(filepath.Join(dir, store.File), true)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	ctx := context.Background()
	cli := store.CLI("test")
	st.Init(ctx, cli)
	st.AddUser(ctx, cli, "alice", []string{"dev"})
	st.AddUser(ctx, cli, "bob", nil)
	fps = map[string]string{}
	for _, u := range []string{"root", "alice", "bob"} {
		res, err := Issue(ctx, st, c, cli, u, "", 1, false, nil, false)
		if err != nil {
			t.Fatal(err)
		}
		fps[u] = res.Cert.Fingerprint
	}
	fps["ROOT"] = strings.ToUpper(fps["root"])
	s := &Server{Store: st, CA: c, Token: token}
	h := s.Handler()
	s.refresh(ctx)
	return s, h
}

// fps maps test users to the fingerprint of a live certificate of theirs.
var fps map[string]string

func do(h http.Handler, method, path, user, body string, hdr ...string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set(HeaderToken, token)
	if user != "" {
		fp := fps[user]
		if fp == "" {
			fp = strings.Repeat("0", 64)
		}
		req.Header.Set(HeaderFingerprint, fp)
		req.Header.Set(HeaderUsername, user)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Set(hdr[i], hdr[i+1])
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	return w
}

func TestAuth(t *testing.T) {
	_, h := setup(t)
	req := httptest.NewRequest("GET", "/api/me", nil)
	req.Header.Set(HeaderFingerprint, fps["root"])
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != 401 {
		t.Fatalf("no token: %d", w.Code)
	}
	for _, tc := range []struct {
		method, path, user, body string
		want                     int
	}{
		{"GET", "/api/me", "", "", 403},
		{"GET", "/api/me", "nobody", "", 403},
		{"GET", "/api/me", "alice", "", 200},
		{"GET", "/api/users", "alice", "", 403},
		{"GET", "/api/users", "ROOT", "", 200},
		{"POST", "/api/users", "root", `{"name":"carol","groups":["dev"]}`, 201},
		{"POST", "/api/users", "root", `{"name":"Carol"}`, 409},
		{"POST", "/api/users", "root", `{"name":"b b"}`, 400},
		{"POST", "/api/users", "root", `{"name":"x","admin":true}`, 400},
		{"POST", "/api/users", "root", `{"name":"x"}{"name":"y"}`, 400},
		{"DELETE", "/api/users/root", "root", "", 409},
		{"PUT", "/api/users/root/groups", "root", `{"groups":[]}`, 409},
		{"PUT", "/api/users/bob/groups", "root", `{}`, 400},
		{"PUT", "/api/users/bob/groups", "root", `{"groups":null}`, 400},
		{"PUT", "/api/users/bob/groups", "root", `{"groups":["sudo"],"revision":7}`, 409},
		{"GET", "/api/users", "bob", "", 403},
		{"PUT", "/api/users/bob/groups", "root", `{"groups":["sudo"],"revision":0}`, 200},
		{"GET", "/api/users", "bob", "", 200}, // sudo is read live from the database
		{"GET", "/api/overview", "root", "", 200},
		{"DELETE", "/api/users/nobody", "root", "", 404},
		{"GET", "/api/nope", "root", "", 404},
	} {
		if w := do(h, tc.method, tc.path, tc.user, tc.body); w.Code != tc.want {
			t.Errorf("%s %s as %q: %d, want %d (%s)", tc.method, tc.path, tc.user, w.Code, tc.want, w.Body)
		}
	}
	// The feed is not reachable through the panel (which always sends a username).
	if w := do(h, "GET", "/caddy/v1/state", "root", ""); w.Code != 404 {
		t.Errorf("feed through the panel: %d", w.Code)
	}
	// Writes: JSON only, and never cross-site.
	if w := do(h, "POST", "/api/certs/00/revoke", "root", ""); w.Code != 415 {
		t.Errorf("revoke without JSON: %d", w.Code)
	}
	if w := do(h, "POST", "/api/certs/00/revoke", "root", `{"why":1}`); w.Code != 400 {
		t.Errorf("revoke with a body: %d", w.Code)
	}
	if w := do(h, "POST", "/api/users", "root", `{"name":"eve"}`, "Sec-Fetch-Site", "cross-site"); w.Code != 403 {
		t.Errorf("cross-site write: %d", w.Code)
	}
}

func TestIssueRevokeAndFeed(t *testing.T) {
	s, h := setup(t)
	w := do(h, "GET", "/caddy/v1/state", "", "")
	var st State
	json.Unmarshal(w.Body.Bytes(), &st)
	if w.Code != 200 || len(st.Entries) != 3 || st.Snapshot == "" || !strings.Contains(st.CA, "BEGIN CERTIFICATE") {
		t.Fatalf("state: %d %s", w.Code, w.Body)
	}

	// A long poll at the current version wakes up on a change.
	done := make(chan *httptest.ResponseRecorder)
	go func() { done <- do(h, "GET", "/caddy/v1/state?since="+st.Snapshot, "", "") }()
	time.Sleep(100 * time.Millisecond)
	w = do(h, "POST", "/api/users/alice/certs", "root", `{"label":"laptop","days":10}`)
	var issued issueResponse
	json.Unmarshal(w.Body.Bytes(), &issued)
	if w.Code != 201 || issued.P12 == "" || len(issued.Password) != 24 || issued.Filename != "alice-laptop-"+issued.Cert.Serial[:8]+".p12" {
		t.Fatalf("issue: %d %s", w.Code, w.Body)
	}
	select {
	case w = <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("long poll did not wake")
	}
	var after State
	json.Unmarshal(w.Body.Bytes(), &after)
	if len(after.Entries) != 4 || after.Snapshot == st.Snapshot {
		t.Fatalf("after issue: %s", w.Body)
	}
	// An explicitly supplied CSR is never replaced by a server-made key.
	if w := do(h, "POST", "/api/users/alice/certs", "root", `{"csr":""}`); w.Code != 400 {
		t.Fatalf("empty csr: %d %s", w.Code, w.Body)
	}

	if w := do(h, "POST", "/api/users/alice/certs", "root", `{"days":9999}`); w.Code != 400 {
		t.Fatalf("too long: %d", w.Code)
	}
	if w := do(h, "POST", "/api/users/alice/certs", "root", `{"csr":"nope"}`); w.Code != 400 {
		t.Fatalf("bad csr: %d", w.Code)
	}
	if w := do(h, "POST", "/api/certs/"+issued.Cert.Serial+"/revoke", "root", `{}`); w.Code != 200 {
		t.Fatalf("revoke: %d %s", w.Code, w.Body)
	}
	_, entries, _ := s.Store.Access(context.Background())
	if len(entries) != 3 {
		t.Fatal("revoked certificate still listed")
	}
	// Certificate filters ignore case, and lists never carry PEM.
	w = do(h, "GET", "/api/certs?user=ALICE", "root", "")
	var certs []store.Cert
	json.Unmarshal(w.Body.Bytes(), &certs)
	if len(certs) != 2 || certs[0].PEM != "" {
		t.Fatalf("certs for ALICE: %s", w.Body)
	}
}

func TestSnapshotIsContent(t *testing.T) {
	a := []store.AccessEntry{{Fingerprint: "a", Username: "u", Groups: []string{"g"}, NotAfter: 1}}
	b := []store.AccessEntry{{Fingerprint: "a", Username: "u", Groups: []string{"h"}, NotAfter: 1}}
	if Snapshot("ca", a) == Snapshot("ca", b) || Snapshot("ca", a) != Snapshot("ca", a) {
		t.Fatal("snapshot must follow content")
	}
}
