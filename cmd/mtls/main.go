// Command mtls is a small client-certificate authority for Caddy: users, groups and
// certificates, an admin panel, and the access list the Caddy plugin enforces.
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"os/user"
	"path/filepath"
	"runtime/debug"
	"strings"
	"syscall"
	"text/tabwriter"
	"time"

	"golang.org/x/term"

	"github.com/sweetiephox/mtls/internal/ca"
	"github.com/sweetiephox/mtls/internal/names"
	"github.com/sweetiephox/mtls/internal/server"
	"github.com/sweetiephox/mtls/internal/store"
	"github.com/sweetiephox/mtls/internal/web"
)

// version is stamped by `make build` (-X main.version=<git tag>); a module install
// (`go install …/cmd/mtls@v0.3.0`) reports its module version instead.
var version = "dev"

func init() {
	if version != "dev" {
		return
	}
	if bi, ok := debug.ReadBuildInfo(); ok && bi.Main.Version != "" && bi.Main.Version != "(devel)" {
		version = bi.Main.Version
	}
}

const (
	tokenFile         = "caddy.token"
	minPassphrase     = 12
	defaultListen     = "127.0.0.1:7443"
	credentialName    = "mtls-passphrase"
	defaultDataDir    = "/var/lib/mtls"
	envDataDir        = "MTLS_DATA"
	envPassphraseFile = "MTLS_PASSPHRASE_FILE"
)

const usage = `mtls: a client-certificate authority for Caddy.

Usage:
  mtls init   [-name "mTLS CA"] [-days 3650]       create the CA (asks for a passphrase) and the root user
  mtls serve  [-listen 127.0.0.1:7443]             run the panel and the Caddy feed (asks for the passphrase)
  mtls user   list | show NAME | add NAME [-groups a,b] | groups NAME a,b | del NAME
  mtls cert   list [-user NAME] | issue NAME [-label L] [-days 365] [-out FILE] [-csr FILE] [-modern]
              | revoke SERIAL
  mtls audit  [-limit 50]
  mtls backup -out DIR                              a consistent copy of the data directory, safe while running
  mtls caddy-token                                  print the token the Caddy plugin needs
  mtls version

Every command takes -data DIR (default $MTLS_DATA or /var/lib/mtls).
The passphrase is read from -passphrase-file, $MTLS_PASSPHRASE_FILE,
$CREDENTIALS_DIRECTORY/mtls-passphrase (systemd), or the terminal.
`

func main() {
	if len(os.Args) < 2 {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	var err error
	cmd, args := os.Args[1], os.Args[2:]
	switch cmd {
	case "init":
		err = cmdInit(args)
	case "serve":
		err = cmdServe(args)
	case "user", "users":
		err = cmdUser(args)
	case "cert", "certs":
		err = cmdCert(args)
	case "audit":
		err = cmdAudit(args)
	case "backup":
		err = cmdBackup(args)
	case "caddy-token":
		err = cmdToken(args)
	case "version", "-version", "--version":
		fmt.Println("mtls", version)
	case "help", "-h", "-help", "--help":
		fmt.Print(usage)
	default:
		fmt.Fprintf(os.Stderr, "mtls: unknown command %q\n\n%s", cmd, usage)
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "mtls:", err)
		os.Exit(1)
	}
}

// --- flags shared by every command ---

type common struct {
	fs             *flag.FlagSet
	data           string
	passphraseFile string
	json           bool
}

func newFlags(name string, passphrase, jsonOut bool) *common {
	c := &common{fs: flag.NewFlagSet("mtls "+name, flag.ExitOnError)}
	def := os.Getenv(envDataDir)
	if def == "" {
		def = defaultDataDir
	}
	c.fs.StringVar(&c.data, "data", def, "data directory")
	if passphrase {
		c.fs.StringVar(&c.passphraseFile, "passphrase-file", os.Getenv(envPassphraseFile), "file holding the CA passphrase (- for stdin)")
	}
	if jsonOut {
		c.fs.BoolVar(&c.json, "json", false, "print JSON")
	}
	return c
}

// parseN is parse, refusing more than max positional arguments.
func (c *common) parseN(args []string, max int) []string {
	pos := c.parse(args)
	if len(pos) > max {
		fmt.Fprintf(os.Stderr, "%s: unexpected argument %q\n", c.fs.Name(), pos[max])
		os.Exit(2)
	}
	return pos
}

// parse parses flags that may come before or after positional arguments.
func (c *common) parse(args []string) []string {
	var pos []string
	for {
		c.fs.Parse(args)
		args = c.fs.Args()
		if len(args) == 0 {
			return pos
		}
		pos = append(pos, args[0])
		args = args[1:]
	}
}

func (c *common) open() (*store.Store, error) {
	if _, err := os.Stat(filepath.Join(c.data, store.File)); err != nil {
		return nil, fmt.Errorf("no mtls data in %s (run `mtls init`, or pass -data)", c.data)
	}
	if err := checkOwner(c.data); err != nil {
		return nil, err
	}
	return store.Open(filepath.Join(c.data, store.File), false)
}

func (c *common) loadCA() (*ca.CA, error) {
	pass, err := c.passphrase(false)
	if err != nil {
		return nil, err
	}
	return ca.Load(c.data, pass)
}

func (c *common) passphrase(confirm bool) (string, error) {
	file := c.passphraseFile
	if file == "" {
		if dir := os.Getenv("CREDENTIALS_DIRECTORY"); dir != "" {
			if _, err := os.Stat(filepath.Join(dir, credentialName)); err == nil {
				file = filepath.Join(dir, credentialName)
			}
		}
	}
	if file == "-" {
		// stdin: `sudo -u mtls` can't open /dev/stdin when the pipe belongs to root
		b, err := io.ReadAll(os.Stdin)
		if err != nil {
			return "", err
		}
		return strings.TrimRight(string(b), "\r\n"), nil
	}
	if file != "" {
		b, err := os.ReadFile(file)
		if err != nil {
			return "", err
		}
		return strings.TrimRight(string(b), "\r\n"), nil
	}
	tty, err := os.OpenFile("/dev/tty", os.O_RDWR, 0)
	if err != nil {
		return "", errors.New("no terminal to ask for the passphrase: pass -passphrase-file")
	}
	defer tty.Close()
	ask := func(prompt string) (string, error) {
		fmt.Fprint(tty, prompt)
		b, err := term.ReadPassword(int(tty.Fd()))
		fmt.Fprintln(tty)
		return string(b), err
	}
	p, err := ask("CA passphrase: ")
	if err != nil {
		return "", err
	}
	if confirm {
		again, err := ask("Again: ")
		if err != nil {
			return "", err
		}
		if again != p {
			return "", errors.New("the passphrases differ")
		}
	}
	return p, nil
}

func actor() store.Actor {
	name := "unknown"
	if u, err := user.Current(); err == nil {
		name = u.Username
	}
	return store.CLI(name)
}

// --- init ---

func cmdInit(args []string) error {
	c := newFlags("init", true, false)
	cn := c.fs.String("name", "mTLS CA", "the CA's common name")
	days := c.fs.Int("days", 3650, "how long the CA is valid")
	c.parseN(args, 0)

	// Everything that can be checked is checked before anything is written.
	if *days < 1 {
		return errors.New("-days must be at least 1")
	}
	if strings.TrimSpace(*cn) == "" {
		return errors.New("-name must not be empty")
	}
	if err := checkOwner(c.data); err != nil {
		return err
	}
	if err := os.MkdirAll(c.data, 0o700); err != nil {
		return err
	}
	if err := os.Chmod(c.data, 0o700); err != nil {
		return err
	}
	lock := filepath.Join(c.data, ".init.lock")
	lf, err := os.OpenFile(lock, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return fmt.Errorf("another init is running in %s (or one crashed: remove %s)", c.data, lock)
	}
	lf.Close()
	defer os.Remove(lock)
	if _, err := os.Stat(filepath.Join(c.data, store.File)); err == nil {
		return fmt.Errorf("%s is already initialised", c.data)
	}
	pass, err := c.passphrase(true)
	if err != nil {
		return err
	}
	if len(pass) < minPassphrase {
		return fmt.Errorf("use a passphrase of at least %d characters", minPassphrase)
	}

	// Build everything in a staging directory, then move it in, the database last: the
	// database is what marks a data directory as initialised, so a crash or an error
	// leaves at most files a retry replaces.
	stage, err := os.MkdirTemp(c.data, ".init-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	authority, err := ca.Create(stage, *cn, *days, pass)
	if err != nil {
		return err
	}
	st, err := store.Open(filepath.Join(stage, store.File), true)
	if err != nil {
		return err
	}
	if err := st.Init(context.Background(), actor()); err != nil {
		st.Close()
		return err
	}
	if err := st.Close(); err != nil {
		return err
	}
	tok := make([]byte, 32)
	if _, err := rand.Read(tok); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(stage, tokenFile), []byte("mtls_"+hex.EncodeToString(tok)+"\n"), 0o600); err != nil {
		return err
	}
	for _, f := range []string{ca.CertFile, ca.KeyFile, tokenFile, store.File} {
		os.Remove(filepath.Join(c.data, f+"-wal"))
		os.Remove(filepath.Join(c.data, f+"-shm"))
		if err := os.Rename(filepath.Join(stage, f), filepath.Join(c.data, f)); err != nil {
			return err
		}
	}
	me := "this user"
	if u, err := user.Current(); err == nil {
		me = u.Username
	}
	fmt.Printf(`Created the CA "%s" (valid until %s) and the user root (group sudo) in %s.

Run every mtls command on it as %s (e.g. sudo -u %[4]s mtls ...): files another user
writes there, root included, are files the server can't open.

Next:
  1. Issue root's certificate and import the .p12 on your device:
       mtls cert issue root -label laptop -data %[3]s
  2. Run the server: deploy/mtls.service stores the passphrase as a systemd credential
     (check the .cred file exists before starting it), or by hand:
       mtls serve -data %[3]s
  3. Build Caddy with the plugin, give it the token from
       mtls caddy-token -data %[3]s
     and turn off HTTP/3 (global option: servers { protocols h1 h2 }).
`, *cn, authority.Cert.NotAfter.Format(time.DateOnly), c.data, me)
	return nil
}

// --- serve ---

func cmdServe(args []string) error {
	c := newFlags("serve", true, false)
	listen := c.fs.String("listen", defaultListen, "address to listen on: host:port, or unix:/path/to.sock")
	c.parseN(args, 0)
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))

	if fi, err := os.Stat(c.data); err == nil && fi.Mode().Perm()&0o077 != 0 {
		log.Warn("the data directory is accessible to other users; chmod 700 it", "dir", c.data)
	}
	st, err := c.open()
	if err != nil {
		return err
	}
	defer st.Close()
	authority, err := c.loadCA()
	if err != nil {
		return err
	}
	tok, err := os.ReadFile(filepath.Join(c.data, tokenFile))
	if err != nil {
		return err
	}
	ui, err := web.New()
	if err != nil {
		return err
	}
	token := strings.TrimSpace(string(tok))
	if len(token) < 32 {
		return fmt.Errorf("%s is empty or too short; restore it, or write a new random token there and give Caddy the same one", filepath.Join(c.data, tokenFile))
	}
	srv := &server.Server{Store: st, CA: authority, Token: token, UI: ui, Log: log}
	h := srv.Handler()

	ln, err := listenOn(*listen)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	watchDone := make(chan struct{})
	go func() { srv.Watch(ctx); close(watchDone) }() // releases long polls when ctx ends

	hs := &http.Server{
		Handler:           h,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second, // longer than the 25 s long poll
		IdleTimeout:       120 * time.Second,
		MaxHeaderBytes:    64 << 10,
	}
	shutdownDone := make(chan struct{})
	go func() {
		defer close(shutdownDone)
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := hs.Shutdown(sctx); err != nil {
			hs.Close()
		}
	}()
	log.Info("mtls serving", "listen", *listen, "ca", authority.Cert.Subject.CommonName, "version", version)
	err = hs.Serve(ln)
	if !errors.Is(err, http.ErrServerClosed) {
		stop()
		<-shutdownDone
		<-watchDone
		return err
	}
	// Wait for in-flight requests to drain before the deferred store close.
	<-shutdownDone
	<-watchDone
	return nil
}

func listenOn(addr string) (net.Listener, error) {
	if path, ok := strings.CutPrefix(addr, "unix:"); ok {
		if fi, err := os.Lstat(path); err == nil && fi.Mode()&os.ModeSocket != 0 {
			// Only remove a stale socket: if something answers, another server owns it.
			if conn, err := net.DialTimeout("unix", path, time.Second); err == nil {
				conn.Close()
				return nil, fmt.Errorf("another process is serving on %s", path)
			}
			os.Remove(path)
		}
		ln, err := net.Listen("unix", path)
		if err != nil {
			return nil, err
		}
		if err := os.Chmod(path, 0o660); err != nil {
			ln.Close()
			return nil, err
		}
		return ln, nil
	}
	return net.Listen("tcp", addr)
}

// --- user ---

func cmdUser(args []string) error {
	if len(args) == 0 {
		return errors.New("user: list | show NAME | add NAME [-groups a,b] | groups NAME a,b | del NAME")
	}
	sub, args := args[0], args[1:]
	c := newFlags("user "+sub, false, true)
	groupsFlag := c.fs.String("groups", "", "comma-separated groups (add)")
	pos := c.parse(args)
	st, err := c.open()
	if err != nil {
		return err
	}
	defer st.Close()
	ctx := context.Background()

	need := func(n int) error {
		if len(pos) != n {
			return fmt.Errorf("user %s: expected %d argument(s)", sub, n)
		}
		return nil
	}
	switch sub {
	case "list", "ls":
		if err := need(0); err != nil {
			return err
		}
		users, err := st.Users(ctx)
		if err != nil {
			return err
		}
		if c.json {
			return printJSON(users)
		}
		tw := table("USER", "GROUPS", "LIVE CERTS", "CREATED")
		for _, u := range users {
			fmt.Fprintf(tw, "%s\t%s\t%d\t%s\n", u.Name, dash(strings.Join(u.Groups, ",")), u.LiveCerts, u.CreatedAt.Format(time.DateOnly))
		}
		return tw.Flush()
	case "show":
		if err := need(1); err != nil {
			return err
		}
		u, err := st.User(ctx, pos[0])
		if err != nil {
			return err
		}
		certs, err := st.Certs(ctx, u.Name)
		if err != nil {
			return err
		}
		if c.json {
			return printJSON(map[string]any{"user": u, "certs": certs})
		}
		fmt.Printf("user    %s\ngroups  %s\ncreated %s by %s\n\n", u.Name, dash(strings.Join(u.Groups, ",")), u.CreatedAt.Format(time.DateTime), u.CreatedBy)
		return printCerts(certs)
	case "add":
		if err := need(1); err != nil {
			return err
		}
		groups, err := names.ParseGroups(*groupsFlag)
		if err != nil {
			return err
		}
		u, err := st.AddUser(ctx, actor(), pos[0], groups)
		if err != nil {
			return err
		}
		fmt.Printf("added %s (groups: %s)\n", u.Name, dash(strings.Join(u.Groups, ",")))
	case "groups":
		if len(pos) != 2 {
			return errors.New("user groups NAME a,b,c   (replaces the list; clear it with \"\")")
		}
		groups, err := names.ParseGroups(pos[1])
		if err != nil {
			return err
		}
		u, err := st.SetGroups(ctx, actor(), pos[0], groups, nil)
		if err != nil {
			return err
		}
		fmt.Printf("%s: groups %s\n", u.Name, dash(strings.Join(u.Groups, ",")))
	case "del", "delete", "rm":
		if err := need(1); err != nil {
			return err
		}
		if err := st.DeleteUser(ctx, actor(), pos[0]); err != nil {
			return err
		}
		fmt.Printf("deleted %s and revoked their certificates\n", pos[0])
	default:
		return fmt.Errorf("user: unknown subcommand %q", sub)
	}
	return nil
}

// --- cert ---

func cmdCert(args []string) error {
	if len(args) == 0 {
		return errors.New("cert: list [-user NAME] | issue NAME [flags] | revoke SERIAL")
	}
	sub, args := args[0], args[1:]
	c := newFlags("cert "+sub, sub == "issue", true)
	userFlag := c.fs.String("user", "", "only this user's certificates (list)")
	label := c.fs.String("label", "", "a name for the device or purpose, e.g. laptop (issue)")
	days := c.fs.Int("days", 365, "validity in days (issue)")
	out := c.fs.String("out", "", "where to write the .p12 (or .crt with -csr) (issue)")
	csrFile := c.fs.String("csr", "", "sign this PEM certificate request instead of making a key (issue)")
	modern := c.fs.Bool("modern", false, "AES-256 PKCS#12 instead of the macOS/iOS-compatible 3DES (issue)")
	pos := c.parse(args)
	st, err := c.open()
	if err != nil {
		return err
	}
	defer st.Close()
	ctx := context.Background()

	switch sub {
	case "list", "ls":
		if len(pos) != 0 {
			return errors.New("cert list [-user NAME]")
		}
		certs, err := st.Certs(ctx, *userFlag)
		if err != nil {
			return err
		}
		if c.json {
			return printJSON(certs)
		}
		return printCerts(certs)
	case "issue":
		if len(pos) != 1 {
			return errors.New("cert issue NAME [-label L] [-days N] [-out FILE] [-csr FILE]")
		}
		withCSR := *csrFile != ""
		var csr []byte
		if withCSR {
			if csr, err = os.ReadFile(*csrFile); err != nil {
				return err
			}
		}
		u, err := st.User(ctx, pos[0])
		if err != nil {
			return err
		}
		// Reserve the output before issuing, so a name clash can't leave a live
		// certificate nobody has.
		ext := ".p12"
		if withCSR {
			ext = ".crt"
		}
		f, path, err := reserve(*out, u.Name, *label, ext)
		if err != nil {
			return err
		}
		written := false
		defer func() {
			if !written {
				f.Close()
				os.Remove(path)
			}
		}()
		authority, err := c.loadCA()
		if err != nil {
			return err
		}
		res, err := server.Issue(ctx, st, authority, actor(), u.Name, *label, *days, withCSR, csr, *modern)
		if err != nil {
			return err
		}
		data := []byte(res.Cert.PEM)
		if res.P12 != nil {
			data = res.P12
		}
		_, werr := f.Write(data)
		if cerr := f.Close(); werr == nil {
			werr = cerr
		}
		if werr != nil {
			os.Remove(path)
			written = true // handled
			if _, rerr := st.RevokeCert(ctx, actor(), res.Cert.Serial); rerr != nil {
				return fmt.Errorf("writing %s failed (%v) and revoking the new certificate %s failed too (%v): revoke it", path, werr, res.Cert.Serial, rerr)
			}
			return fmt.Errorf("writing %s failed, so the new certificate %s was revoked: %w", path, res.Cert.Serial, werr)
		}
		written = true
		fmt.Printf("issued %s for %s, expires %s\nwrote  %s\n", res.Cert.Serial, res.Cert.Username, res.Cert.NotAfter.Format(time.DateOnly), path)
		if res.Password != "" {
			fmt.Printf("p12 password (shown once): %s\n", res.Password)
		}
	case "revoke":
		if len(pos) != 1 {
			return errors.New("cert revoke SERIAL")
		}
		cert, err := st.RevokeCert(ctx, actor(), pos[0])
		if err != nil {
			return err
		}
		fmt.Printf("revoked %s (%s)\n", cert.Serial, cert.Username)
	default:
		return fmt.Errorf("cert: unknown subcommand %q", sub)
	}
	return nil
}

// --- audit, token ---

func cmdAudit(args []string) error {
	c := newFlags("audit", false, true)
	limit := c.fs.Int("limit", 50, "how many entries")
	c.parseN(args, 0)
	st, err := c.open()
	if err != nil {
		return err
	}
	defer st.Close()
	entries, err := st.Audit(context.Background(), *limit, 0)
	if err != nil {
		return err
	}
	if c.json {
		return printJSON(entries)
	}
	tw := table("WHEN (UTC)", "ACTOR", "ACTION", "TARGET", "DETAIL")
	for _, e := range entries {
		fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\n", e.At.Format(time.DateTime), e.Actor, e.Action, e.Target, e.Detail)
	}
	return tw.Flush()
}

func cmdToken(args []string) error {
	c := newFlags("caddy-token", false, false)
	c.parseN(args, 0)
	b, err := os.ReadFile(filepath.Join(c.data, tokenFile))
	if err != nil {
		return err
	}
	fmt.Println(strings.TrimSpace(string(b)))
	return nil
}

// --- output ---

func table(cols ...string) *tabwriter.Writer {
	tw := tabwriter.NewWriter(os.Stdout, 0, 0, 2, ' ', 0)
	fmt.Fprintln(tw, strings.Join(cols, "\t"))
	return tw
}

func printCerts(certs []store.Cert) error {
	tw := table("SERIAL", "USER", "LABEL", "STATUS", "EXPIRES", "FINGERPRINT")
	for _, c := range certs {
		fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\t%s\n", c.Serial, c.Username, dash(c.Label), c.Status, c.NotAfter.Format(time.DateOnly), c.Fingerprint[:16]+"…")
	}
	return tw.Flush()
}

func printJSON(v any) error {
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	return enc.Encode(v)
}

func dash(s string) string {
	if s == "" {
		return "-"
	}
	return s
}

// reserve creates the output file exclusively (0600): the path given, or
// <user>[-<label>]<ext> in the current directory, numbered if that exists.
func reserve(out, username, label, ext string) (*os.File, string, error) {
	open := func(p string) (*os.File, error) {
		return os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	}
	if out != "" {
		f, err := open(out)
		return f, out, err
	}
	base := username
	if label != "" {
		base += "-" + label
	}
	for i := 1; i < 100; i++ {
		p := base + ext
		if i > 1 {
			p = fmt.Sprintf("%s-%d%s", base, i, ext)
		}
		f, err := open(p)
		if err == nil {
			return f, p, nil
		}
		if !errors.Is(err, os.ErrExist) {
			return nil, "", err
		}
	}
	return nil, "", fmt.Errorf("too many %s* files here: pass -out", base)
}

// --- backup ---

func cmdBackup(args []string) error {
	c := newFlags("backup", false, false)
	out := c.fs.String("out", "", "a new directory to write the backup to")
	c.parseN(args, 0)
	if *out == "" {
		return errors.New("backup -out DIR")
	}
	st, err := c.open()
	if err != nil {
		return err
	}
	defer st.Close()
	if err := os.Mkdir(*out, 0o700); err != nil {
		return err
	}
	if err := st.Backup(context.Background(), filepath.Join(*out, store.File)); err != nil {
		return err
	}
	for _, f := range []string{ca.CertFile, ca.KeyFile, tokenFile} {
		b, err := os.ReadFile(filepath.Join(c.data, f))
		if err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(*out, f), b, 0o600); err != nil {
			return err
		}
	}
	fmt.Printf("backed up %s to %s (the CA key stays encrypted; keep the passphrase elsewhere)\n", c.data, *out)
	return nil
}
