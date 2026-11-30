package store

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/sweetiephox/mtls/internal/names"
)

func newStore(t *testing.T) *Store {
	t.Helper()
	s, err := Open(filepath.Join(t.TempDir(), File), true)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	if err := s.Init(context.Background(), CLI("test")); err != nil {
		t.Fatal(err)
	}
	return s
}

func cert(serial, fp string, notAfter time.Time) NewCert {
	return NewCert{Serial: serial, Fingerprint: fp, PEM: "x", NotBefore: time.Now(), NotAfter: notAfter}
}

var cli = CLI("t")

func TestRules(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)

	root, err := s.User(ctx, "ROOT")
	if err != nil || root.Name != names.Root || !names.HasGroup(root.Groups, names.Sudo) {
		t.Fatalf("root = %+v, %v", root, err)
	}
	if err := s.DeleteUser(ctx, cli, "root"); !errors.Is(err, ErrRule) {
		t.Fatalf("delete root: %v", err)
	}
	if _, err := s.SetGroups(ctx, cli, "Root", []string{"dev"}, nil); !errors.Is(err, ErrRule) {
		t.Fatalf("root without sudo: %v", err)
	}
	if _, err := s.SetGroups(ctx, cli, "root", []string{"SUDO", "dev"}, nil); err != nil {
		t.Fatalf("root keeps sudo in another case: %v", err)
	}
	if _, err := s.AddUser(ctx, cli, "bad name", nil); !errors.Is(err, names.ErrInvalid) {
		t.Fatalf("invalid name: %v", err)
	}
	if _, err := s.AddUser(ctx, cli, "alice", []string{"a,b"}); !errors.Is(err, names.ErrInvalid) {
		t.Fatalf("comma in group: %v", err)
	}
	u, err := s.AddUser(ctx, cli, "alice", []string{"ops", "dev", "OPS"})
	if err != nil || len(u.Groups) != 2 || u.Groups[0] != "dev" {
		t.Fatalf("alice = %+v, %v", u, err)
	}
	if _, err := s.AddUser(ctx, cli, "Alice", nil); !errors.Is(err, ErrExists) {
		t.Fatalf("duplicate (case): %v", err)
	}
}

func TestAccessListAndVersion(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	v0, _ := s.Version(ctx)
	s.AddUser(ctx, cli, "alice", []string{"dev"})
	if _, err := s.AddCert(ctx, cli, "ALICE", cert("01", "fp1", time.Now().Add(time.Hour))); err != nil {
		t.Fatal(err)
	}
	s.AddCert(ctx, cli, "alice", cert("02", "fp2", time.Now().Add(-time.Hour))) // expired
	s.AddCert(ctx, cli, "alice", cert("03", "fp3", time.Now().Add(time.Hour)))
	if _, err := s.RevokeCert(ctx, cli, "03"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RevokeCert(ctx, cli, "03"); !errors.Is(err, ErrRule) {
		t.Fatalf("double revoke: %v", err)
	}
	v, entries, err := s.Access(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if v <= v0 || len(entries) != 1 || entries[0].Fingerprint != "fp1" || entries[0].Username != "alice" || entries[0].Groups[0] != "dev" {
		t.Fatalf("v=%d entries=%+v", v, entries)
	}
	if _, err := s.SetGroups(ctx, cli, "alice", []string{"ops"}, nil); err != nil {
		t.Fatal(err)
	}
	_, entries, _ = s.Access(ctx)
	if entries[0].Groups[0] != "ops" {
		t.Fatalf("groups are live: %+v", entries)
	}
	if err := s.DeleteUser(ctx, cli, "alice"); err != nil {
		t.Fatal(err)
	}
	_, entries, _ = s.Access(ctx)
	certs, _ := s.Certs(ctx, "")
	if len(entries) != 0 || len(certs) != 0 {
		t.Fatalf("delete cascades: %v %v", entries, certs)
	}
	audit, _ := s.Audit(ctx, 0, 0)
	if len(audit) != 8 || audit[0].Action != "user.delete" {
		t.Fatalf("audit = %+v", audit)
	}
}

func TestPanelActorAndRevision(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	s.AddCert(ctx, cli, "root", cert("0a", "fproot", time.Now().Add(time.Hour)))
	u, _ := s.AddUser(ctx, cli, "bob", nil)
	s.AddCert(ctx, cli, "bob", cert("0b", "fpbob", time.Now().Add(time.Hour)))
	root := Actor{Name: "root", Fingerprint: "fproot"}
	bob := Actor{Name: "bob", Fingerprint: "fpbob"}

	if _, err := s.AddUser(ctx, bob, "eve", nil); !errors.Is(err, ErrForbidden) {
		t.Fatalf("non-sudo write: %v", err)
	}
	stale := u.Revision
	u2, err := s.SetGroups(ctx, root, "BOB", []string{"sudo"}, &stale)
	if err != nil || u2.Revision != stale+1 || u2.Name != "bob" {
		t.Fatalf("conditional update: %+v %v", u2, err)
	}
	if _, err := s.SetGroups(ctx, root, "bob", []string{}, &stale); !errors.Is(err, ErrStale) {
		t.Fatalf("stale revision: %v", err)
	}
	if _, err := s.AddUser(ctx, bob, "eve", nil); err != nil {
		t.Fatalf("promoted bob: %v", err)
	}
	// A revoked certificate stops authorizing at once, whatever Caddy still holds.
	s.RevokeCert(ctx, cli, "0b")
	if _, err := s.AddUser(ctx, bob, "mallory", nil); !errors.Is(err, ErrForbidden) {
		t.Fatalf("revoked actor: %v", err)
	}
	if _, err := s.UserByFingerprint(ctx, "fpbob"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("revoked fingerprint resolves: %v", err)
	}
	// Certificate filters ignore case.
	if certs, _ := s.Certs(ctx, "BOB"); len(certs) != 1 || certs[0].PEM != "" {
		t.Fatalf("case-insensitive filter / no pem: %+v", certs)
	}
	c, _ := s.Counts(ctx)
	if c.Users != 3 || c.LiveCerts != 1 || c.Groups != 1 {
		t.Fatalf("counts: %+v", c)
	}
	page, _ := s.Audit(ctx, 2, 0)
	older, _ := s.Audit(ctx, 2, page[1].ID)
	if len(older) != 2 || older[0].ID >= page[1].ID {
		t.Fatalf("audit cursor: %+v %+v", page, older)
	}
}

func TestReservedPathAndBackup(t *testing.T) {
	ctx := context.Background()
	dir := filepath.Join(t.TempDir(), "odd?name#100%")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	s, err := Open(filepath.Join(dir, File), true)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Init(ctx, cli); err != nil {
		t.Fatal(err)
	}
	if err := s.Backup(ctx, filepath.Join(dir, "copy.db")); err != nil {
		t.Fatal(err)
	}
	s.Close()
	if _, err := os.Stat(filepath.Join(dir, File)); err != nil {
		t.Fatalf("database not where asked: %v", err)
	}
	b, err := Open(filepath.Join(dir, "copy.db"), false)
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	if _, err := b.User(ctx, "root"); err != nil {
		t.Fatalf("backup unreadable: %v", err)
	}
}
