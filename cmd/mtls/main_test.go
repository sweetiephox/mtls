package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

var bin string

func TestMain(m *testing.M) {
	dir, err := os.MkdirTemp("", "mtls-cli-")
	if err != nil {
		panic(err)
	}
	bin = filepath.Join(dir, "mtls")
	if out, err := exec.Command("go", "build", "-o", bin, ".").CombinedOutput(); err != nil {
		panic(string(out))
	}
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

type env struct {
	t    *testing.T
	data string
	pass string
	cwd  string
}

func newEnv(t *testing.T, dataName string) *env {
	t.Helper()
	root := t.TempDir()
	e := &env{t: t, data: filepath.Join(root, dataName), pass: filepath.Join(root, "pass"), cwd: root}
	os.WriteFile(e.pass, []byte("correct horse battery\n"), 0o600)
	return e
}

func (e *env) run(args ...string) (string, error) {
	cmd := exec.Command(bin, args...)
	cmd.Dir = e.cwd
	cmd.Env = append(os.Environ(), "MTLS_DATA="+e.data, "MTLS_PASSPHRASE_FILE="+e.pass)
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func (e *env) ok(args ...string) string {
	e.t.Helper()
	out, err := e.run(args...)
	if err != nil {
		e.t.Fatalf("mtls %v: %v\n%s", args, err, out)
	}
	return out
}

func (e *env) fails(want string, args ...string) {
	e.t.Helper()
	out, err := e.run(args...)
	if err == nil || !strings.Contains(out, want) {
		e.t.Fatalf("mtls %v: want failure containing %q, got %v\n%s", args, want, err, out)
	}
}

func TestInitValidatesBeforeWriting(t *testing.T) {
	e := newEnv(t, "data")
	e.fails("at least 1", "init", "-days", "0")
	if entries, _ := os.ReadDir(e.data); len(entries) != 0 {
		t.Fatalf("failed init left %v", entries)
	}
	e.fails("unexpected argument", "init", "extra")
	e.ok("init")
	e.fails("already initialised", "init")
	for _, f := range []string{"ca.crt", "ca.key.age", "caddy.token", "mtls.db"} {
		if _, err := os.Stat(filepath.Join(e.data, f)); err != nil {
			t.Errorf("%s: %v", f, err)
		}
	}
}

func TestDataDirWithURICharacters(t *testing.T) {
	e := newEnv(t, "odd?dir#1")
	e.ok("init")
	if _, err := os.Stat(filepath.Join(e.data, "mtls.db")); err != nil {
		t.Fatal(err)
	}
	e.ok("user", "add", "alice")
}

func TestIssueAndGroups(t *testing.T) {
	e := newEnv(t, "data")
	e.ok("init")
	e.ok("user", "add", "alice", "-groups", "dev")
	e.fails("replaces the list", "user", "groups", "alice") // never clears by omission
	if out := e.ok("user", "groups", "alice", ""); !strings.Contains(out, "groups -") {
		t.Fatalf("explicit clear: %s", out)
	}

	// An existing output file is refused before anything is issued.
	os.WriteFile(filepath.Join(e.cwd, "taken.p12"), []byte("x"), 0o600)
	e.fails("exists", "cert", "issue", "alice", "-out", "taken.p12")
	if out := e.ok("cert", "list", "-user", "ALICE"); strings.Contains(out, "live") {
		t.Fatalf("a refused issue left a live certificate:\n%s", out)
	}
	// An explicit but empty CSR is an error, never a server-made key.
	os.WriteFile(filepath.Join(e.cwd, "empty.csr"), nil, 0o600)
	e.fails("certificate request", "cert", "issue", "alice", "-csr", "empty.csr")

	// Default names never collide.
	e.ok("cert", "issue", "alice", "-label", "phone")
	e.ok("cert", "issue", "alice", "-label", "phone")
	for _, f := range []string{"alice-phone.p12", "alice-phone-2.p12"} {
		if fi, err := os.Stat(filepath.Join(e.cwd, f)); err != nil || fi.Mode().Perm() != 0o600 {
			t.Fatalf("%s: %v", f, err)
		}
	}
	e.ok("backup", "-out", filepath.Join(e.cwd, "bk"))
	if _, err := os.Stat(filepath.Join(e.cwd, "bk", "mtls.db")); err != nil {
		t.Fatal(err)
	}
}

// `-passphrase-file -` reads stdin, as in `systemd-creds decrypt ... | sudo -u mtls mtls ...`.
func TestPassphraseFromStdin(t *testing.T) {
	e := newEnv(t, "data")
	e.ok("init")
	for stdin, want := range map[string]string{"correct horse battery\n": "", "wrong horse battery\n": "passphrase"} {
		cmd := exec.Command(bin, "cert", "issue", "root", "-label", "stdin", "-passphrase-file", "-")
		cmd.Dir = e.cwd
		cmd.Env = append(os.Environ(), "MTLS_DATA="+e.data, "MTLS_PASSPHRASE_FILE=")
		cmd.Stdin = strings.NewReader(stdin)
		out, err := cmd.CombinedOutput()
		if want == "" && err != nil {
			t.Fatalf("right passphrase on stdin: %v\n%s", err, out)
		}
		if want != "" && (err == nil || !strings.Contains(strings.ToLower(string(out)), want)) {
			t.Fatalf("wrong passphrase on stdin: want a %q error, got %v\n%s", want, err, out)
		}
	}
}

// The data directory and its files must belong to whoever runs mtls (checkOwner): the
// owner itself always passes, and init's next steps say to run everything as that user.
func TestInitNamesTheOwner(t *testing.T) {
	e := newEnv(t, "data")
	out := e.ok("init")
	if !strings.Contains(out, "Run every mtls command on it as") || !strings.Contains(out, "protocols h1 h2") {
		t.Fatalf("init's next steps:\n%s", out)
	}
	e.ok("user", "list")
}
