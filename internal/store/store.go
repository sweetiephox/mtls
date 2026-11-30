// Package store keeps users, their groups, certificates and the audit log in SQLite,
// and enforces the rules every change must keep, whoever makes it (the panel or the CLI).
//
// Every change runs in one transaction together with its audit entry and a bump of the
// access-list version, which is how a running server (and through it Caddy) notices a
// change made by the CLI.
package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/sweetiephox/mtls/internal/names"

	_ "modernc.org/sqlite"
)

// File is the database's file name in the data directory.
const File = "mtls.db"

var (
	ErrNotFound = errors.New("not found")
	ErrExists   = errors.New("already exists")
	// ErrRule is a change refused because it would break an invariant.
	ErrRule = errors.New("not allowed")
	// ErrForbidden is a panel change by someone who is (no longer) allowed to make it.
	ErrForbidden = errors.New("forbidden")
	// ErrStale is a conditional change whose revision no longer matches.
	ErrStale = errors.New("changed since you loaded it")
)

const schemaVersion = 2

// migrations[v] takes a store from schema v to v+1.
var migrations = map[int]string{
	1: `ALTER TABLE users ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;`,
}

const schema = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE users (
	name       TEXT PRIMARY KEY COLLATE NOCASE,
	groups     TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL,
	created_by TEXT NOT NULL,
	revision   INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE certs (
	serial      TEXT PRIMARY KEY,
	username    TEXT NOT NULL REFERENCES users(name) ON DELETE CASCADE,
	label       TEXT NOT NULL DEFAULT '',
	fingerprint TEXT NOT NULL UNIQUE,
	not_before  INTEGER NOT NULL,
	not_after   INTEGER NOT NULL,
	created_at  INTEGER NOT NULL,
	created_by  TEXT NOT NULL,
	revoked_at  INTEGER,
	revoked_by  TEXT,
	pem         TEXT NOT NULL
);
CREATE INDEX certs_username ON certs(username);
CREATE TABLE audit (
	id     INTEGER PRIMARY KEY AUTOINCREMENT,
	at     INTEGER NOT NULL,
	actor  TEXT NOT NULL,
	action TEXT NOT NULL,
	target TEXT NOT NULL,
	detail TEXT NOT NULL DEFAULT ''
);
`

// Store is an open database.
type Store struct{ db *sql.DB }

// User is a user and their groups.
type User struct {
	Name      string    `json:"name"`
	Groups    []string  `json:"groups"`
	CreatedAt time.Time `json:"created_at"`
	CreatedBy string    `json:"created_by"`
	LiveCerts int       `json:"live_certs"`
	Revision  int64     `json:"revision"`
}

// Actor is who makes a change. The CLI is trusted (it already holds the data directory);
// a panel change carries the fingerprint of the certificate its request came with, and
// the transaction itself checks that this certificate is live and its owner in sudo.
type Actor struct {
	Name        string // audit name: a username, or cli:<os user>
	Fingerprint string // panel only
}

// CLI is an actor for the command line.
func CLI(osUser string) Actor { return Actor{Name: "cli:" + osUser} }

// Cert is an issued client certificate.
type Cert struct {
	Serial      string     `json:"serial"`
	Username    string     `json:"username"`
	Label       string     `json:"label"`
	Fingerprint string     `json:"fingerprint"`
	NotBefore   time.Time  `json:"not_before"`
	NotAfter    time.Time  `json:"not_after"`
	CreatedAt   time.Time  `json:"created_at"`
	CreatedBy   string     `json:"created_by"`
	RevokedAt   *time.Time `json:"revoked_at"`
	RevokedBy   string     `json:"revoked_by,omitempty"`
	Status      string     `json:"status"` // live, revoked, expired
	PEM         string     `json:"pem,omitempty"`
}

// AuditEntry is one line of the audit log.
type AuditEntry struct {
	ID     int64     `json:"id"`
	At     time.Time `json:"at"`
	Actor  string    `json:"actor"`
	Action string    `json:"action"`
	Target string    `json:"target"`
	Detail string    `json:"detail"`
}

// AccessEntry maps one live certificate to its user and groups.
type AccessEntry struct {
	Fingerprint string   `json:"fingerprint"`
	Username    string   `json:"username"`
	Groups      []string `json:"groups"`
	NotAfter    int64    `json:"not_after"`
}

// Open opens (and, with create, creates) the database at path, migrating an older
// schema in place.
func Open(path string, create bool) (*Store, error) {
	mode := "rw"
	if create {
		mode = "rwc"
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	dsn := "file:" + escapePath(filepath.ToSlash(abs)) + "?mode=" + mode +
		"&_pragma=foreign_keys(1)&_pragma=busy_timeout(10000)&_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)&_txlock=immediate"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	s := &Store{db: db}
	if err := db.Ping(); err != nil {
		db.Close()
		return nil, fmt.Errorf("opening %s: %w", path, err)
	}
	if !create {
		if err := s.migrate(); err != nil {
			db.Close()
			return nil, fmt.Errorf("%s: %w", path, err)
		}
	}
	return s, nil
}

func (s *Store) migrate() error {
	var v int
	if err := s.db.QueryRow(`PRAGMA user_version`).Scan(&v); err != nil {
		return err
	}
	if v < 1 || v > schemaVersion {
		return fmt.Errorf("schema version %d, this build reads 1-%d", v, schemaVersion)
	}
	for ; v < schemaVersion; v++ {
		err := s.tx(context.Background(), func(tx *sql.Tx) error {
			if _, err := tx.Exec(migrations[v]); err != nil {
				return err
			}
			_, err := tx.Exec(fmt.Sprintf(`PRAGMA user_version = %d`, v+1))
			return err
		})
		if err != nil {
			return fmt.Errorf("migrating schema %d to %d: %w", v, v+1, err)
		}
	}
	return nil
}

// escapePath percent-encodes everything but unreserved characters and '/', so a data
// directory named with '?', '#' or '%' stays a path inside the SQLite URI.
func escapePath(p string) string {
	var b strings.Builder
	for i := 0; i < len(p); i++ {
		c := p[i]
		if c == '/' || c == '-' || c == '_' || c == '.' || c == '~' ||
			('a' <= c && c <= 'z') || ('A' <= c && c <= 'Z') || ('0' <= c && c <= '9') {
			b.WriteByte(c)
		} else {
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}

// Close closes the database.
func (s *Store) Close() error { return s.db.Close() }

// Init creates the schema and the root user (in the sudo group). Run once, on an empty
// database.
func (s *Store) Init(ctx context.Context, actor Actor) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.Exec(schema); err != nil {
			return err
		}
		if _, err := tx.Exec(fmt.Sprintf(`PRAGMA user_version = %d`, schemaVersion)); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO meta(key, value) VALUES ('version', '0')`); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO users(name, groups, created_at, created_by) VALUES (?, ?, ?, ?)`,
			names.Root, names.Sudo, now(), actor.Name); err != nil {
			return err
		}
		return change(tx, actor.Name, "init", names.Root, "created the CA and the root user")
	})
}

// Version is the access-list version: it moves on every change.
func (s *Store) Version(ctx context.Context) (int64, error) {
	var v string
	if err := s.db.QueryRowContext(ctx, `SELECT value FROM meta WHERE key = 'version'`).Scan(&v); err != nil {
		return 0, err
	}
	return strconv.ParseInt(v, 10, 64)
}

type querier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

const userSelect = `SELECT u.name, u.groups, u.created_at, u.created_by, u.revision,
	(SELECT count(*) FROM certs c WHERE c.username = u.name AND c.revoked_at IS NULL AND c.not_after > ?)
	FROM users u`

// Users lists every user, by name.
func (s *Store) Users(ctx context.Context) ([]User, error) {
	rows, err := s.db.QueryContext(ctx, userSelect+` ORDER BY u.name COLLATE NOCASE`, now())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []User{}
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// User returns one user (name matched case-insensitively).
func (s *Store) User(ctx context.Context, name string) (User, error) {
	return getUser(ctx, s.db, name)
}

func getUser(ctx context.Context, q querier, name string) (User, error) {
	u, err := scanUser(q.QueryRowContext(ctx, userSelect+` WHERE u.name = ?`, now(), name))
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, fmt.Errorf("user %q: %w", name, ErrNotFound)
	}
	return u, err
}

// UserByFingerprint returns the owner of a live certificate.
func (s *Store) UserByFingerprint(ctx context.Context, fingerprint string) (User, error) {
	var name string
	err := s.db.QueryRowContext(ctx, `SELECT username FROM certs WHERE fingerprint = ? AND revoked_at IS NULL AND not_after > ?`,
		strings.ToLower(fingerprint), now()).Scan(&name)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, fmt.Errorf("certificate: %w", ErrNotFound)
	}
	if err != nil {
		return User{}, err
	}
	return s.User(ctx, name)
}

// Counts are the overview's numbers.
type Counts struct {
	Users     int `json:"users"`
	LiveCerts int `json:"live_certs"`
	Groups    int `json:"groups"`
}

// Counts returns the number of users, live certificates and distinct groups.
func (s *Store) Counts(ctx context.Context) (Counts, error) {
	var c Counts
	if err := s.db.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM users),
		(SELECT count(*) FROM certs WHERE revoked_at IS NULL AND not_after > ?)`, now()).Scan(&c.Users, &c.LiveCerts); err != nil {
		return c, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT groups FROM users WHERE groups != ''`)
	if err != nil {
		return c, err
	}
	defer rows.Close()
	seen := map[string]bool{}
	for rows.Next() {
		var g string
		if err := rows.Scan(&g); err != nil {
			return c, err
		}
		for _, x := range splitGroups(g) {
			seen[strings.ToLower(x)] = true
		}
	}
	c.Groups = len(seen)
	return c, rows.Err()
}

// AddUser creates a user with the given groups.
func (s *Store) AddUser(ctx context.Context, actor Actor, name string, groups []string) (User, error) {
	if err := names.Check("user", name); err != nil {
		return User{}, err
	}
	groups, err := names.NormalizeGroups(groups)
	if err != nil {
		return User{}, err
	}
	var out User
	err = s.tx(ctx, func(tx *sql.Tx) error {
		if err := authorize(tx, actor); err != nil {
			return err
		}
		var n int
		if err := tx.QueryRow(`SELECT count(*) FROM users WHERE name = ?`, name).Scan(&n); err != nil {
			return err
		}
		if n > 0 {
			return fmt.Errorf("user %q: %w", name, ErrExists)
		}
		if _, err := tx.Exec(`INSERT INTO users(name, groups, created_at, created_by) VALUES (?, ?, ?, ?)`,
			name, strings.Join(groups, ","), now(), actor.Name); err != nil {
			return err
		}
		if err := change(tx, actor.Name, "user.add", name, "groups: "+groupsText(groups)); err != nil {
			return err
		}
		out, err = getUser(ctx, tx, name)
		return err
	})
	return out, err
}

// SetGroups replaces a user's groups. Root always keeps sudo. With revision, the change
// only applies if the user is still at that revision.
func (s *Store) SetGroups(ctx context.Context, actor Actor, name string, groups []string, revision *int64) (User, error) {
	groups, err := names.NormalizeGroups(groups)
	if err != nil {
		return User{}, err
	}
	var out User
	err = s.tx(ctx, func(tx *sql.Tx) error {
		if err := authorize(tx, actor); err != nil {
			return err
		}
		canonical, err := canonicalUser(tx, name)
		if err != nil {
			return err
		}
		if revision != nil {
			var cur int64
			if err := tx.QueryRow(`SELECT revision FROM users WHERE name = ?`, canonical).Scan(&cur); err != nil {
				return err
			}
			if cur != *revision {
				return fmt.Errorf("%s's groups %w (revision %d, now %d): reload and try again", canonical, ErrStale, *revision, cur)
			}
		}
		if strings.EqualFold(canonical, names.Root) && !names.HasGroup(groups, names.Sudo) {
			return fmt.Errorf("root always stays in %s: %w", names.Sudo, ErrRule)
		}
		if _, err := tx.Exec(`UPDATE users SET groups = ?, revision = revision + 1 WHERE name = ?`, strings.Join(groups, ","), canonical); err != nil {
			return err
		}
		if err := change(tx, actor.Name, "user.groups", canonical, "groups: "+groupsText(groups)); err != nil {
			return err
		}
		out, err = getUser(ctx, tx, canonical)
		return err
	})
	return out, err
}

// DeleteUser removes a user and all their certificates. Root cannot be deleted.
func (s *Store) DeleteUser(ctx context.Context, actor Actor, name string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := authorize(tx, actor); err != nil {
			return err
		}
		canonical, err := canonicalUser(tx, name)
		if err != nil {
			return err
		}
		if strings.EqualFold(canonical, names.Root) {
			return fmt.Errorf("root cannot be deleted: %w", ErrRule)
		}
		var live int
		if err := tx.QueryRow(`SELECT count(*) FROM certs WHERE username = ? AND revoked_at IS NULL AND not_after > ?`,
			canonical, now()).Scan(&live); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM users WHERE name = ?`, canonical); err != nil {
			return err
		}
		return change(tx, actor.Name, "user.delete", canonical, fmt.Sprintf("%d live certificate(s) revoked", live))
	})
}

// NewCert is what AddCert records.
type NewCert struct {
	Serial, Fingerprint, Label, PEM string
	NotBefore, NotAfter             time.Time
}

// AddCert records a certificate issued to a user.
func (s *Store) AddCert(ctx context.Context, actor Actor, username string, c NewCert) (Cert, error) {
	if c.Label != "" {
		if err := names.Check("label", c.Label); err != nil {
			return Cert{}, err
		}
	}
	var out Cert
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if err := authorize(tx, actor); err != nil {
			return err
		}
		canonical, err := canonicalUser(tx, username)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO certs(serial, username, label, fingerprint, not_before, not_after, created_at, created_by, pem)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			c.Serial, canonical, c.Label, c.Fingerprint, c.NotBefore.Unix(), c.NotAfter.Unix(), now(), actor.Name, c.PEM); err != nil {
			return err
		}
		detail := "expires " + c.NotAfter.UTC().Format(time.DateOnly)
		if c.Label != "" {
			detail = "label " + c.Label + ", " + detail
		}
		if err := change(tx, actor.Name, "cert.issue", canonical+"/"+c.Serial, detail); err != nil {
			return err
		}
		out, err = getCert(ctx, tx, c.Serial)
		return err
	})
	return out, err
}

// RevokeCert revokes a certificate by serial.
func (s *Store) RevokeCert(ctx context.Context, actor Actor, serial string) (Cert, error) {
	serial = strings.ToLower(strings.TrimSpace(serial))
	var out Cert
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if err := authorize(tx, actor); err != nil {
			return err
		}
		var username string
		var revoked sql.NullInt64
		err := tx.QueryRow(`SELECT username, revoked_at FROM certs WHERE serial = ?`, serial).Scan(&username, &revoked)
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("certificate %s: %w", serial, ErrNotFound)
		}
		if err != nil {
			return err
		}
		if revoked.Valid {
			return fmt.Errorf("certificate %s is already revoked: %w", serial, ErrRule)
		}
		if _, err := tx.Exec(`UPDATE certs SET revoked_at = ?, revoked_by = ? WHERE serial = ?`, now(), actor.Name, serial); err != nil {
			return err
		}
		if err := change(tx, actor.Name, "cert.revoke", username+"/"+serial, ""); err != nil {
			return err
		}
		out, err = getCert(ctx, tx, serial)
		return err
	})
	return out, err
}

const certCols = `serial, username, label, fingerprint, not_before, not_after, created_at, created_by, revoked_at, revoked_by`

// Cert returns one certificate by serial, with its PEM.
func (s *Store) Cert(ctx context.Context, serial string) (Cert, error) {
	return getCert(ctx, s.db, serial)
}

func getCert(ctx context.Context, q querier, serial string) (Cert, error) {
	var p string
	row := q.QueryRowContext(ctx, `SELECT `+certCols+`, pem FROM certs WHERE serial = ?`, strings.ToLower(serial))
	c, err := scanCert(row, &p)
	if errors.Is(err, sql.ErrNoRows) {
		return Cert{}, fmt.Errorf("certificate %s: %w", serial, ErrNotFound)
	}
	c.PEM = p
	return c, err
}

// Certs lists certificates without their PEM, newest first; username "" lists
// everyone's, otherwise one user's (matched case-insensitively).
func (s *Store) Certs(ctx context.Context, username string) ([]Cert, error) {
	q := `SELECT ` + certCols + ` FROM certs`
	args := []any{}
	if username != "" {
		q += ` WHERE username = ? COLLATE NOCASE`
		args = append(args, username)
	}
	rows, err := s.db.QueryContext(ctx, q+` ORDER BY created_at DESC, serial`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Cert{}
	for rows.Next() {
		c, err := scanCert(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// Access returns the access list: every live certificate with its user's groups, and
// the version it was read at (both in one read transaction).
func (s *Store) Access(ctx context.Context) (int64, []AccessEntry, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return 0, nil, err
	}
	defer tx.Rollback()
	var vs string
	if err := tx.QueryRow(`SELECT value FROM meta WHERE key = 'version'`).Scan(&vs); err != nil {
		return 0, nil, err
	}
	v, _ := strconv.ParseInt(vs, 10, 64)
	rows, err := tx.Query(`SELECT c.fingerprint, u.name, u.groups, c.not_after FROM certs c JOIN users u ON u.name = c.username
		WHERE c.revoked_at IS NULL AND c.not_after > ? ORDER BY c.fingerprint`, now())
	if err != nil {
		return 0, nil, err
	}
	defer rows.Close()
	out := []AccessEntry{}
	for rows.Next() {
		var e AccessEntry
		var g string
		if err := rows.Scan(&e.Fingerprint, &e.Username, &g, &e.NotAfter); err != nil {
			return 0, nil, err
		}
		e.Groups = splitGroups(g)
		out = append(out, e)
	}
	return v, out, rows.Err()
}

// Audit returns the newest entries, up to limit; with before > 0, only entries older than
// that id (cursor paging).
func (s *Store) Audit(ctx context.Context, limit int, before int64) ([]AuditEntry, error) {
	if limit <= 0 || limit > 1000 {
		limit = 200
	}
	if before <= 0 {
		before = 1<<63 - 1
	}
	rows, err := s.db.QueryContext(ctx, `SELECT id, at, actor, action, target, detail FROM audit WHERE id < ? ORDER BY id DESC LIMIT ?`, before, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AuditEntry{}
	for rows.Next() {
		var e AuditEntry
		var at int64
		if err := rows.Scan(&e.ID, &at, &e.Actor, &e.Action, &e.Target, &e.Detail); err != nil {
			return nil, err
		}
		e.At = time.Unix(at, 0).UTC()
		out = append(out, e)
	}
	return out, rows.Err()
}

// Backup writes a consistent copy of the live database to path (which must not exist),
// safe while the server and the CLI are using it.
func (s *Store) Backup(ctx context.Context, path string) error {
	_, err := s.db.ExecContext(ctx, `VACUUM INTO ?`, path)
	return err
}

// authorize checks, inside the change's transaction, that a panel actor's certificate is
// still live and its owner still in sudo (a revocation or demotion may have committed
// since Caddy last refreshed its list). CLI actors pass.
func authorize(tx *sql.Tx, a Actor) error {
	if a.Fingerprint == "" {
		return nil
	}
	var name, groups string
	err := tx.QueryRow(`SELECT u.name, u.groups FROM certs c JOIN users u ON u.name = c.username
		WHERE c.fingerprint = ? AND c.revoked_at IS NULL AND c.not_after > ?`, strings.ToLower(a.Fingerprint), now()).Scan(&name, &groups)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("your certificate is no longer valid: %w", ErrForbidden)
	}
	if err != nil {
		return err
	}
	if !strings.EqualFold(name, a.Name) || !names.HasGroup(splitGroups(groups), names.Sudo) {
		return fmt.Errorf("only members of the sudo group may do this: %w", ErrForbidden)
	}
	return nil
}

func (s *Store) tx(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		tx.Rollback()
		return err
	}
	return tx.Commit()
}

// change bumps the access-list version and writes the audit entry, inside the caller's
// transaction.
func change(tx *sql.Tx, actor, action, target, detail string) error {
	if _, err := tx.Exec(`UPDATE meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'version'`); err != nil {
		return err
	}
	_, err := tx.Exec(`INSERT INTO audit(at, actor, action, target, detail) VALUES (?, ?, ?, ?, ?)`, now(), actor, action, target, detail)
	return err
}

func canonicalUser(tx *sql.Tx, name string) (string, error) {
	var canonical string
	err := tx.QueryRow(`SELECT name FROM users WHERE name = ?`, name).Scan(&canonical)
	if errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("user %q: %w", name, ErrNotFound)
	}
	return canonical, err
}

type scanner interface{ Scan(...any) error }

func scanUser(r scanner) (User, error) {
	var u User
	var g string
	var at int64
	if err := r.Scan(&u.Name, &g, &at, &u.CreatedBy, &u.Revision, &u.LiveCerts); err != nil {
		return User{}, err
	}
	u.Groups = splitGroups(g)
	u.CreatedAt = time.Unix(at, 0).UTC()
	return u, nil
}

func scanCert(r scanner, extra ...any) (Cert, error) {
	var c Cert
	var nb, na, ca int64
	var ra sql.NullInt64
	var rb sql.NullString
	if err := r.Scan(append([]any{&c.Serial, &c.Username, &c.Label, &c.Fingerprint, &nb, &na, &ca, &c.CreatedBy, &ra, &rb}, extra...)...); err != nil {
		return Cert{}, err
	}
	c.NotBefore = time.Unix(nb, 0).UTC()
	c.NotAfter = time.Unix(na, 0).UTC()
	c.CreatedAt = time.Unix(ca, 0).UTC()
	switch {
	case ra.Valid:
		t := time.Unix(ra.Int64, 0).UTC()
		c.RevokedAt = &t
		c.RevokedBy = rb.String
		c.Status = "revoked"
	case !c.NotAfter.After(time.Now()):
		c.Status = "expired"
	default:
		c.Status = "live"
	}
	return c, nil
}

func splitGroups(s string) []string {
	if s == "" {
		return []string{}
	}
	return strings.Split(s, ",")
}

func groupsText(g []string) string {
	if len(g) == 0 {
		return "(none)"
	}
	return strings.Join(g, ",")
}

func now() int64 { return time.Now().Unix() }
