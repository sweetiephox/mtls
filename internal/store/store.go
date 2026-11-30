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
)

const schemaVersion = 1

const schema = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE users (
	name       TEXT PRIMARY KEY COLLATE NOCASE,
	groups     TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL,
	created_by TEXT NOT NULL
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
}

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

// Open opens (and, with create, creates) the database at path.
func Open(path string, create bool) (*Store, error) {
	mode := "rw"
	if create {
		mode = "rwc"
	}
	dsn := "file:" + path + "?mode=" + mode +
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
		var v int
		if err := db.QueryRow(`PRAGMA user_version`).Scan(&v); err != nil {
			db.Close()
			return nil, err
		}
		if v != schemaVersion {
			db.Close()
			return nil, fmt.Errorf("%s: schema version %d, this build reads %d", path, v, schemaVersion)
		}
	}
	return s, nil
}

// Close closes the database.
func (s *Store) Close() error { return s.db.Close() }

// Init creates the schema and the root user (in the sudo group). Run once, on an empty
// database.
func (s *Store) Init(ctx context.Context, actor string) error {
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
			names.Root, names.Sudo, now(), actor); err != nil {
			return err
		}
		return change(tx, actor, "init", names.Root, "created the CA and the root user")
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

// Users lists every user, by name.
func (s *Store) Users(ctx context.Context) ([]User, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT u.name, u.groups, u.created_at, u.created_by,
		       (SELECT count(*) FROM certs c WHERE c.username = u.name AND c.revoked_at IS NULL AND c.not_after > ?)
		FROM users u ORDER BY u.name COLLATE NOCASE`, now())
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
	row := s.db.QueryRowContext(ctx, `
		SELECT u.name, u.groups, u.created_at, u.created_by,
		       (SELECT count(*) FROM certs c WHERE c.username = u.name AND c.revoked_at IS NULL AND c.not_after > ?)
		FROM users u WHERE u.name = ?`, now(), name)
	u, err := scanUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, fmt.Errorf("user %q: %w", name, ErrNotFound)
	}
	return u, err
}

// AddUser creates a user with the given groups.
func (s *Store) AddUser(ctx context.Context, actor, name string, groups []string) (User, error) {
	if err := names.Check("user", name); err != nil {
		return User{}, err
	}
	groups, err := names.NormalizeGroups(groups)
	if err != nil {
		return User{}, err
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRow(`SELECT count(*) FROM users WHERE name = ?`, name).Scan(&n); err != nil {
			return err
		}
		if n > 0 {
			return fmt.Errorf("user %q: %w", name, ErrExists)
		}
		if _, err := tx.Exec(`INSERT INTO users(name, groups, created_at, created_by) VALUES (?, ?, ?, ?)`,
			name, strings.Join(groups, ","), now(), actor); err != nil {
			return err
		}
		return change(tx, actor, "user.add", name, "groups: "+groupsText(groups))
	})
	if err != nil {
		return User{}, err
	}
	return s.User(ctx, name)
}

// SetGroups replaces a user's groups. Root always keeps sudo.
func (s *Store) SetGroups(ctx context.Context, actor, name string, groups []string) (User, error) {
	groups, err := names.NormalizeGroups(groups)
	if err != nil {
		return User{}, err
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		canonical, err := canonicalUser(tx, name)
		if err != nil {
			return err
		}
		if strings.EqualFold(canonical, names.Root) && !names.HasGroup(groups, names.Sudo) {
			return fmt.Errorf("root always stays in %s: %w", names.Sudo, ErrRule)
		}
		if _, err := tx.Exec(`UPDATE users SET groups = ? WHERE name = ?`, strings.Join(groups, ","), canonical); err != nil {
			return err
		}
		return change(tx, actor, "user.groups", canonical, "groups: "+groupsText(groups))
	})
	if err != nil {
		return User{}, err
	}
	return s.User(ctx, name)
}

// DeleteUser removes a user and all their certificates. Root cannot be deleted.
func (s *Store) DeleteUser(ctx context.Context, actor, name string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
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
		return change(tx, actor, "user.delete", canonical, fmt.Sprintf("%d live certificate(s) revoked", live))
	})
}

// NewCert is what AddCert records.
type NewCert struct {
	Serial, Fingerprint, Label, PEM string
	NotBefore, NotAfter             time.Time
}

// AddCert records a certificate issued to a user.
func (s *Store) AddCert(ctx context.Context, actor, username string, c NewCert) (Cert, error) {
	if c.Label != "" {
		if err := names.Check("label", c.Label); err != nil {
			return Cert{}, err
		}
	}
	err := s.tx(ctx, func(tx *sql.Tx) error {
		canonical, err := canonicalUser(tx, username)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO certs(serial, username, label, fingerprint, not_before, not_after, created_at, created_by, pem)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			c.Serial, canonical, c.Label, c.Fingerprint, c.NotBefore.Unix(), c.NotAfter.Unix(), now(), actor, c.PEM); err != nil {
			return err
		}
		detail := "expires " + c.NotAfter.UTC().Format(time.DateOnly)
		if c.Label != "" {
			detail = "label " + c.Label + ", " + detail
		}
		return change(tx, actor, "cert.issue", canonical+"/"+c.Serial, detail)
	})
	if err != nil {
		return Cert{}, err
	}
	return s.Cert(ctx, c.Serial)
}

// RevokeCert revokes a certificate by serial.
func (s *Store) RevokeCert(ctx context.Context, actor, serial string) (Cert, error) {
	serial = strings.ToLower(strings.TrimSpace(serial))
	err := s.tx(ctx, func(tx *sql.Tx) error {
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
		if _, err := tx.Exec(`UPDATE certs SET revoked_at = ?, revoked_by = ? WHERE serial = ?`, now(), actor, serial); err != nil {
			return err
		}
		return change(tx, actor, "cert.revoke", username+"/"+serial, "")
	})
	if err != nil {
		return Cert{}, err
	}
	return s.Cert(ctx, serial)
}

const certCols = `serial, username, label, fingerprint, not_before, not_after, created_at, created_by, revoked_at, revoked_by, pem`

// Cert returns one certificate by serial.
func (s *Store) Cert(ctx context.Context, serial string) (Cert, error) {
	row := s.db.QueryRowContext(ctx, `SELECT `+certCols+` FROM certs WHERE serial = ?`, strings.ToLower(serial))
	c, err := scanCert(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Cert{}, fmt.Errorf("certificate %s: %w", serial, ErrNotFound)
	}
	return c, err
}

// Certs lists certificates, newest first; username "" lists everyone's.
func (s *Store) Certs(ctx context.Context, username string) ([]Cert, error) {
	q := `SELECT ` + certCols + ` FROM certs`
	args := []any{}
	if username != "" {
		q += ` WHERE username = ?`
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
		c.PEM = ""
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

// Audit returns the newest entries, up to limit.
func (s *Store) Audit(ctx context.Context, limit int) ([]AuditEntry, error) {
	if limit <= 0 || limit > 1000 {
		limit = 200
	}
	rows, err := s.db.QueryContext(ctx, `SELECT id, at, actor, action, target, detail FROM audit ORDER BY id DESC LIMIT ?`, limit)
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
	if err := r.Scan(&u.Name, &g, &at, &u.CreatedBy, &u.LiveCerts); err != nil {
		return User{}, err
	}
	u.Groups = splitGroups(g)
	u.CreatedAt = time.Unix(at, 0).UTC()
	return u, nil
}

func scanCert(r scanner) (Cert, error) {
	var c Cert
	var nb, na, ca int64
	var ra sql.NullInt64
	var rb sql.NullString
	if err := r.Scan(&c.Serial, &c.Username, &c.Label, &c.Fingerprint, &nb, &na, &ca, &c.CreatedBy, &ra, &rb, &c.PEM); err != nil {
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
