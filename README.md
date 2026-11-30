# mtls

Client-certificate access for anything behind [Caddy](https://caddyserver.com), without
running a PKI.

- **One small server** (`mtls`): a certificate authority, users and groups, an admin panel
  and a CLI. One Go binary, one SQLite file.
- **One Caddy plugin**: a site opts in with a single line, and every request that reaches
  your app carries who is calling:

  ```caddyfile
  app.example.com {
  	mtls
  	reverse_proxy localhost:3000
  }
  ```

  ```http
  X-mTLS-Username: alice
  X-mTLS-Groups: dev,ops
  ```

No passwords, no login pages, no OAuth proxy. If your device has a certificate the CA
issued and that hasn't been revoked, you're in; otherwise the TLS handshake asks for one and
the request is refused.

## How it works

```
 browser ──TLS + client cert──▶ Caddy ──X-mTLS-Username / X-mTLS-Groups──▶ your app
                                  ▲
                                  │ access list (long poll, near-instant)
                                  │
                              mtls serve ◀── panel (mtls_panel site) and CLI
                              CA · users · groups · certificates · audit log
```

- **The model is deliberately flat.** There are users, and users have groups. That's all:
  no roles, no inheritance, no machine/human split.
- **`root`** is created by `mtls init` and is in the group **`sudo`**. Anyone in `sudo` can
  create and delete users, set anyone's groups, issue and revoke certificates, and use the
  admin panel. `root` can't be deleted and can't leave `sudo`, so you can't lock yourself
  out.
- **Groups are free-form**: give a user `ops` and there's now a group `ops`. A site can
  require any of a list of groups (`mtls ops admins`).
- **Identity is the certificate's SHA-256 fingerprint.** Caddy verifies the chain against
  the CA, then looks the fingerprint up in the access list it holds in memory. A
  certificate that isn't on the list (revoked, expired, or signed by anything else) gets
  nothing.
- **Changes are live.** While the feed between the server and Caddy is healthy, revoking a
  certificate, deleting a user or changing groups reaches Caddy in about a second, and
  applies to connections that are already open. Groups belong to the user, not the
  certificate, so changing them needs no reissue.
- **Names** (users, groups) are 1–64 characters of `A-Z a-z 0-9 -`, starting with a letter
  or digit, unique regardless of case. So the groups header is always a plain
  comma-separated list. Certificate labels follow the same characters but are only
  descriptive (two certificates may share one).

## Install

You need Go 1.26+ (and Node 24+ to build the panel).

```bash
git clone https://github.com/sweetiephox/mtls && cd mtls
make build                 # builds the panel and embeds it: bin/mtls
sudo install bin/mtls /usr/local/bin/
```

Caddy with the plugin, via [xcaddy](https://github.com/caddyserver/xcaddy):

```bash
xcaddy build --with github.com/sweetiephox/mtls/caddy
```

The plugin is its own Go module (`/caddy`) and depends only on Caddy, so it adds nothing
else to your Caddy build.

## Set up

On the machine that will hold the CA (Linux with systemd shown; any OS works):

```bash
sudo useradd --system --home-dir /var/lib/mtls --shell /usr/sbin/nologin mtls
sudo install -d -o mtls -g mtls -m 0700 /var/lib/mtls
sudo -u mtls mtls init -data /var/lib/mtls -name "Example mTLS CA"
```

`init` asks for a passphrase (twice, 12+ characters). It creates the CA (ECDSA P-384, ten
years), encrypts the CA's private key with that passphrase, creates the user `root` in
`sudo`, and writes the token Caddy will use.

**Always run `mtls` as the user that owns the data directory** (`sudo -u mtls mtls ...`),
never as root: the server runs as `mtls` and can't open files root left behind. The CLI
refuses to work on a data directory, or files in it, that belong to someone else, and says
how to give them back.

**Issue your first certificate** and import the `.p12` on your laptop or phone (double-click
on macOS, Settings › install profile on iOS, the browser's certificate settings elsewhere):

```bash
cd /tmp && sudo -u mtls mtls cert issue root -label laptop -data /var/lib/mtls   # writes root-laptop.p12
# prints the .p12's one-time password
```

**Run the server** with the unit in [`deploy/mtls.service`](deploy/mtls.service). Its header
shows how to store the passphrase as an encrypted systemd credential, so the service can
start unattended:

```bash
sudo install -d -m 0700 /etc/mtls
read -rs -p "CA passphrase: " P; echo; printf %s "$P" | sudo systemd-creds encrypt --name=mtls-passphrase - /etc/mtls/passphrase.cred; unset P
sudo chmod 0600 /etc/mtls/passphrase.cred   # it must exist: without it the unit fails with status 243/CREDENTIALS
sudo install -m 0644 deploy/mtls.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now mtls
```

**Give Caddy the token** and configure it (see [`deploy/Caddyfile.example`](deploy/Caddyfile.example)):

```bash
sudo -u mtls mtls caddy-token -data /var/lib/mtls | sudo install -m 0640 -o root -g caddy /dev/stdin /etc/caddy/mtls.token
```

```caddyfile
{
	mtls {
		server     http://127.0.0.1:7443
		token_file /etc/caddy/mtls.token
	}
	# no HTTP/3: see "Things to know"
	servers {
		protocols h1 h2
	}
}

mtls.example.com {
	mtls_panel
}

app.example.com {
	mtls
	reverse_proxy localhost:3000
}
```

Open `https://mtls.example.com`, pick the certificate when the browser asks, and you're in
the panel.

## Using it

### In Caddy

| Directive | What it does |
|---|---|
| `mtls` | Only requests with a known, live client certificate get through. |
| `mtls <group>...` | ...and only if the user is in at least one of these groups. |
| `mtls <matcher> [<group>...]` | Only matching requests need a certificate, e.g. `mtls /admin/* editors`. |
| `mtls_panel` | Serves the mtls admin panel on this site. |

Global options:

| Option | |
|---|---|
| `server` | Where `mtls serve` listens: `http://127.0.0.1:7443`, or `unix//run/mtls/mtls.sock`. |
| `token_file` / `token` | The token from `mtls caddy-token`. Prefer the file; `token {env.MTLS_TOKEN}` also works. |
| `ca_file` | Optional. The CA certificate, if you'd rather not fetch it from the server. |
| `max_stale` | Optional, e.g. `1h`. How long Caddy may keep using its last access list while the server is unreachable; after that, gated requests get a 503 (fail closed). Unset: keep it until the server is back. |

Behind a gated site:

- On every request to a host that uses `mtls`, Caddy first drops anything the client sent
  as `X-mTLS-*`. `X-mTLS-Username` and `X-mTLS-Groups` are then set only on requests the
  gate checked and let through; with a matcher (`mtls /admin/*`), requests outside it reach
  your app without them. HTTP header names are case-insensitive, so your app may see them
  as `X-Mtls-Username`.
- The placeholders `{mtls.username}` and `{mtls.groups}` are available to later directives,
  and access logs show the user as `user_id`.
- Refusals are a plain-text `403` that says why: no certificate, unknown certificate, or not
  in a required group.

Things to know:

- Put `mtls` at the top level of a site block, not inside `handle` or `route`. That's where
  it can also switch on the TLS client-certificate request for the site's hostnames. If you
  misplace it, it fails closed: every request gets a 403.
- **Only trust the headers on sites that use `mtls`.** On a site without it, Caddy passes
  client headers through like any other header.
- On start Caddy fetches the current list from the server. If the server is down, it uses
  the last list it saved (in its data directory) and keeps working; nothing can be revoked
  until the server is back, and `max_stale` bounds how long that lasts. The panel's
  overview shows when Caddy last polled.
- The plugin sets the client-auth mode to *verify if given*, so a browser without a
  certificate gets a readable 403 instead of a handshake error. Certificates from any other
  CA fail the handshake.
- **Turn off HTTP/3** on servers with gated sites (`servers { protocols h1 h2 }`, as above).
  Caddy serves it by default and advertises it (`Alt-Svc`); browsers then move the requests
  after the first one onto QUIC, where they don't reliably present client certificates: the
  page loads, and the panel hangs on "Checking your certificate". The plugin logs a warning
  at startup for every server that asks for client certificates and still serves HTTP/3.

### The panel

The panel lets members of `sudo` manage users, groups and certificates and read the audit
log. Anyone else with a valid certificate sees who they are and nothing more. Issuing from
the panel makes the key on the server, hands it to you once as a `.p12` with a random
password, and forgets it.

### The CLI

The CLI works directly on the data directory (run it as the `mtls` user) and doesn't need
the server to be running. Changes reach Caddy through the server within a second. It is
also the way back in: if root's last certificate expires or is revoked, `mtls cert issue
root` on the server gives you a new one.

```bash
mtls user list
mtls user add alice -groups dev,ops
mtls user groups alice dev,ops,oncall      # replaces the list; clear it with ""
mtls user show alice
mtls user del alice                         # her certificates go with her

mtls cert issue alice -label phone          # writes alice-phone.p12 (or -2, -3...), prints its password
mtls cert issue alice -csr alice.csr -out alice.crt   # sign a CSR: the key never leaves her device
mtls cert issue alice -label laptop -days 90 -modern  # AES-256 .p12 (default is 3DES, for macOS/iOS)
mtls cert list [-user alice]
mtls cert revoke <serial>

mtls audit
mtls backup -out /var/lib/mtls-backups/$(date +%F)   # consistent while the server runs; any dir mtls can write
mtls caddy-token
```

Every command takes `-data DIR` (default `$MTLS_DATA`, else `/var/lib/mtls`) and the list
commands take `-json`. Commands that need the CA key (`serve`, `cert issue`) read the
passphrase from `-passphrase-file` (`-` for stdin), `$MTLS_PASSPHRASE_FILE`,
`$CREDENTIALS_DIRECTORY/mtls-passphrase`, or the terminal. With the systemd credential, an
unattended `cert issue` is
`sudo systemd-creds decrypt --name=mtls-passphrase /etc/mtls/passphrase.cred - | sudo -u mtls mtls cert issue alice -passphrase-file -`.

## Operations

- **Backups:** `mtls backup -out DIR` writes a consistent copy (SQLite `VACUUM INTO`, safe
  while the server runs) plus the CA certificate, the encrypted CA key and the token. Don't
  copy `mtls.db` by hand while the server runs: its recent writes live in `mtls.db-wal`.
  Keep the passphrase somewhere else. A restore is the directory put back with `mtls`
  ownership and mode 0700; Caddy picks the restored list up on its next poll.
- **A new CA** (a fresh `init`) means new certificates for everyone. Caddy refuses to
  install a list from a different CA while it runs (it keeps the old one and logs why);
  reload Caddy once the server runs the new CA.
- **Unix socket:** `mtls serve -listen unix:/run/mtls/mtls.sock` creates the socket 0660
  with the `mtls` group, so add the caddy user to that group (and give `/run/mtls` group
  access, e.g. `RuntimeDirectory=mtls` + `RuntimeDirectoryMode=0750` in the unit). It
  refuses to start if another server already answers on that path.
- **Health:** `GET /healthz` is liveness, `GET /readyz` says whether the access list can be
  built right now.

## Security notes

- **The CA key is encrypted at rest** with [age](https://age-encryption.org) (scrypt)
  under your passphrase: `ca.key.age` in the data directory. `age -d ca.key.age` opens it by
  hand if you ever need to. The running server holds it decrypted in memory only. With the
  systemd unit, the passphrase is itself a credential sealed to the host (TPM2 and/or the
  host's credential secret).
- **The fingerprint list is the real gate**, not the CA. Even someone who stole the CA key
  could mint certificates Caddy would verify, but none would be on the list. Back up the data
  directory (`/var/lib/mtls`) like any secret; lose it and you start a new CA.
- **The server answers only Caddy.** It listens on loopback by default, and every request
  must carry the Caddy token. Only the plugin's own feed and the `mtls_panel` site send it;
  no other backend ever sees it. The panel trusts the username the plugin forwards, but always
  reads that user's groups from its own database. Treat the token like the CA key. If Caddy
  runs on another host, put the connection on a private network or tunnel: the feed is
  plain HTTP.
- **The panel resists CSRF.** Client certificates are sent automatically, like cookies, so
  writes must be same-origin (`Sec-Fetch-Site` / `Origin`) and JSON. Pages get a strict
  Content-Security-Policy that allows exactly their own inline scripts, by hash.
- **CSRs contribute only their public key.** Subject, SANs and extensions always come from
  mtls: client-auth only, CN = username, at most 825 days, never longer than the CA.
- **The `.p12` defaults to 3DES/SHA-1**, because that's what macOS Keychain and iOS import.
  The password is a random 24-character string and the file only carries the key to its
  device. Use `-modern` (or the panel's option) for AES-256.
- **The panel re-checks everything itself.** The plugin forwards the client certificate's
  fingerprint; the server resolves it against its own database on every request and again
  inside every write, so a revoked certificate or a deleted user loses the panel at once,
  even if Caddy's list is a moment old.
- **Long-lived connections** (WebSockets, streams) that are already open survive a
  revocation until they reconnect. Every new request is checked.

## Development

```bash
make build      # panel + binary
make test       # Go tests for the server and the plugin
scripts/e2e.sh bin/mtls ./caddy   # end to end over HTTPS with a Caddy built by xcaddy
cd frontend && npm run dev   # the panel alone (see frontend/README.md)
```

| Path | What |
|---|---|
| `cmd/mtls` | the CLI and `serve` |
| `internal/ca` | the CA: creation, encrypted key, issuing, PKCS#12 |
| `internal/store` | SQLite: users, certificates, audit log, the rules every change keeps |
| `internal/server` | the HTTP API, the panel, the Caddy feed |
| `internal/web` | the embedded panel and its CSP |
| `caddy/` | the Caddy plugin (separate Go module) |
| `frontend/` | the panel (Next.js static export, built on [ui-kit](https://github.com/sweetiephox/ui-kit)) |
| `docs/api.md` | the HTTP API |
| `deploy/` | systemd unit, example Caddyfile |
| `scripts/e2e.sh` | the end-to-end test CI runs |

## License

[MIT](LICENSE)
