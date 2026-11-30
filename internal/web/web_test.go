package web

import (
	"crypto/sha256"
	"encoding/base64"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCSPHashesInlineScriptsOnly(t *testing.T) {
	html := []byte(`<script src="/a.js"></script><script>self.x=1</script><script type="x">y</script>`)
	got := csp(html)
	for _, body := range []string{"self.x=1", "y"} {
		sum := sha256.Sum256([]byte(body))
		if !strings.Contains(got, "'sha256-"+base64.StdEncoding.EncodeToString(sum[:])+"'") {
			t.Errorf("missing hash for %q in %s", body, got)
		}
	}
	if strings.Count(got, "sha256-") != 2 || strings.Contains(got, "unsafe-inline' ;") || strings.Contains(got, "script-src 'self' 'unsafe-inline'") {
		t.Errorf("unexpected policy: %s", got)
	}
}

func TestServesSomethingForEveryPath(t *testing.T) {
	h, err := New()
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{"/", "/users/", "/nope/deeper"} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", p, nil))
		if w.Body.Len() == 0 || w.Header().Get("Content-Security-Policy") == "" || w.Header().Get("X-Frame-Options") != "DENY" {
			t.Errorf("%s: %d, %d bytes, headers %v", p, w.Code, w.Body.Len(), w.Header())
		}
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", "/", nil))
	if w.Code != 405 {
		t.Errorf("POST: %d", w.Code)
	}
}
