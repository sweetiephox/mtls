package store

import (
	"context"
	"errors"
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
	if err := s.Init(context.Background(), "test"); err != nil {
		t.Fatal(err)
	}
	return s
}

func cert(serial, fp string, notAfter time.Time) NewCert {
	return NewCert{Serial: serial, Fingerprint: fp, PEM: "x", NotBefore: time.Now(), NotAfter: notAfter}
}

func TestRules(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)

	root, err := s.User(ctx, "ROOT")
	if err != nil || root.Name != names.Root || !names.HasGroup(root.Groups, names.Sudo) {
		t.Fatalf("root = %+v, %v", root, err)
	}
	if err := s.DeleteUser(ctx, "t", "root"); !errors.Is(err, ErrRule) {
		t.Fatalf("delete root: %v", err)
	}
	if _, err := s.SetGroups(ctx, "t", "Root", []string{"dev"}); !errors.Is(err, ErrRule) {
		t.Fatalf("root without sudo: %v", err)
	}
	if _, err := s.SetGroups(ctx, "t", "root", []string{"SUDO", "dev"}); err != nil {
		t.Fatalf("root keeps sudo in another case: %v", err)
	}
	if _, err := s.AddUser(ctx, "t", "bad name", nil); !errors.Is(err, names.ErrInvalid) {
		t.Fatalf("invalid name: %v", err)
	}
	if _, err := s.AddUser(ctx, "t", "alice", []string{"a,b"}); !errors.Is(err, names.ErrInvalid) {
		t.Fatalf("comma in group: %v", err)
	}
	u, err := s.AddUser(ctx, "t", "alice", []string{"ops", "dev", "OPS"})
	if err != nil || len(u.Groups) != 2 || u.Groups[0] != "dev" {
		t.Fatalf("alice = %+v, %v", u, err)
	}
	if _, err := s.AddUser(ctx, "t", "Alice", nil); !errors.Is(err, ErrExists) {
		t.Fatalf("duplicate (case): %v", err)
	}
}

func TestAccessListAndVersion(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	v0, _ := s.Version(ctx)
	s.AddUser(ctx, "t", "alice", []string{"dev"})
	if _, err := s.AddCert(ctx, "t", "ALICE", cert("01", "fp1", time.Now().Add(time.Hour))); err != nil {
		t.Fatal(err)
	}
	s.AddCert(ctx, "t", "alice", cert("02", "fp2", time.Now().Add(-time.Hour))) // expired
	s.AddCert(ctx, "t", "alice", cert("03", "fp3", time.Now().Add(time.Hour)))
	if _, err := s.RevokeCert(ctx, "t", "03"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RevokeCert(ctx, "t", "03"); !errors.Is(err, ErrRule) {
		t.Fatalf("double revoke: %v", err)
	}
	v, entries, err := s.Access(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if v <= v0 || len(entries) != 1 || entries[0].Fingerprint != "fp1" || entries[0].Username != "alice" || entries[0].Groups[0] != "dev" {
		t.Fatalf("v=%d entries=%+v", v, entries)
	}
	if _, err := s.SetGroups(ctx, "t", "alice", []string{"ops"}); err != nil {
		t.Fatal(err)
	}
	_, entries, _ = s.Access(ctx)
	if entries[0].Groups[0] != "ops" {
		t.Fatalf("groups are live: %+v", entries)
	}
	if err := s.DeleteUser(ctx, "t", "alice"); err != nil {
		t.Fatal(err)
	}
	_, entries, _ = s.Access(ctx)
	certs, _ := s.Certs(ctx, "")
	if len(entries) != 0 || len(certs) != 0 {
		t.Fatalf("delete cascades: %v %v", entries, certs)
	}
	audit, _ := s.Audit(ctx, 0)
	if len(audit) != 8 || audit[0].Action != "user.delete" {
		t.Fatalf("audit = %+v", audit)
	}
}
