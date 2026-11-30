# HTTP API

`mtls serve` answers only the Caddy plugin. Every request except `GET /healthz` (liveness)
and `GET /readyz` (the store is readable and the access list builds; 503 otherwise) must
carry the Caddy token in `X-Mtls-Proxy-Token` (401 otherwise). The plugin adds it in two
places only: its own access-list feed, and the `mtls_panel` site. No other site ever sees
it, and the plugin removes it (and every `X-mTLS-*` header) from client requests.

## Access-list feed (the plugin)

`GET /caddy/v1/state?since=<snapshot>`

- `snapshot` is a hash of the list's content (CA and entries), so a restored or replaced
  database reads as a change even if its version counter is the same.
- If the current snapshot differs from `since` (or `since` is empty), answers at once.
- Otherwise waits up to 25 s for a change, then answers `204 No Content`.
- `503` while the list can't be built (the store is unreadable, or the list is over the
  32 MiB the plugin accepts): Caddy keeps its last good list and logs the failure.
- The server rebuilds the list when anything changes and every 10 s anyway (expiries).
- Requests carrying `X-Mtls-Fingerprint` (that is, coming through the panel site) get 404.

```json
{
  "version": 42,
  "snapshot": "<sha256 hex>",
  "ca": "-----BEGIN CERTIFICATE-----\n...",
  "entries": [
    { "fingerprint": "<sha256 of the certificate DER, lowercase hex>",
      "username": "alice", "groups": ["dev", "ops"], "not_after": 1827000000 }
  ]
}
```

Only live certificates are listed (not revoked, not expired).

## Panel API

Panel requests also carry `X-Mtls-Fingerprint`, the SHA-256 of the client certificate,
set by the plugin. On every request the server resolves it to a certificate that is live
in its database **right now** (403 if not), so a revocation or deletion acts at once even
if Caddy's copy of the list is a moment old. The user is that certificate's owner; the
groups come from the database, never from a header. Every write checks the same again
inside its transaction.

Everything under `/api/` except `GET /api/me` requires the caller to be in `sudo` (403).

Writes (`POST`, `PUT`, `DELETE`) must be same-origin (`Sec-Fetch-Site`/`Origin`, checked
with Go's `http.CrossOriginProtection`), and every body is exactly one JSON value with
`Content-Type: application/json` (unknown fields are refused). Errors are
`{"error": "..."}` with 400 (invalid input), 403, 404, 409 (exists, a stale `revision` —
then also `"code": "stale"` — or a rule: root can't be deleted or leave `sudo`), 415, 500. A mutation answers with the
record exactly as its transaction committed it.

Times are RFC 3339 UTC strings.

| Method and path | Body | Answer |
|---|---|---|
| `GET /api/me` | | `{username, groups[], sudo}` |
| `GET /api/overview` | | `{users, live_certs, groups, feed_last_poll_at}` (`null` if Caddy never polled) |
| `GET /api/users` | | `[User]` |
| `POST /api/users` | `{name, groups[]}` | `201 User` |
| `GET /api/users/{name}` | | `User` + `certs: [Cert]` |
| `PUT /api/users/{name}/groups` | `{groups[], revision?}` | `User`. `groups` is required (`[]` clears); with `revision`, 409 unless the user is still at it |
| `DELETE /api/users/{name}` | | `204` (the user's certificates go with them) |
| `POST /api/users/{name}/certs` | `{label?, days?, csr?, modern?}` | `201 {cert: Cert, p12?, password?, filename}` |
| `GET /api/certs[?user=name]` | | `[Cert]` without `pem`, newest first; `user` ignores case |
| `GET /api/certs/{serial}` | | `Cert` (with `pem`) |
| `POST /api/certs/{serial}/revoke` | exactly `{}` | `Cert` |
| `GET /api/groups` | | `[{name, members[]}]` |
| `GET /api/audit[?limit=200&before=id]` | | `[{id, at, actor, action, target, detail}]`, newest first; `before` pages to older entries |
| `GET /api/ca` | | `{subject, not_before, not_after, fingerprint, pem}` |

```text
User = {name, groups[], created_at, created_by, live_certs, revision}
Cert = {serial, username, label, fingerprint, not_before, not_after, created_at,
        created_by, revoked_at | null, revoked_by?, status: "live"|"revoked"|"expired", pem?}
```

Issuing without `csr` (omitted or `null`) makes a key on the server and returns it once as
a base64 PKCS#12 (`p12`) with its one-time `password`; the key is not kept. With `csr`
present, even empty, it must be a valid PEM request: only its public key is used and the
answer has no `p12`. `filename` is `<user>[-<label>]-<serial prefix>.p12|.crt`. A 2xx
without these fields means the outcome is unknown: check the user's certificates before
retrying. `days` defaults to 365 (max
825), `label` is an optional, descriptive device name (same rules as user names; not unique), `modern` picks
AES-256 PKCS#12 instead of the macOS/iOS-compatible 3DES.

Names (users, groups, labels): 1-64 characters of `A-Z a-z 0-9 -`, starting with a letter
or digit, unique case-insensitively.

Audit actors are panel usernames, or `cli:<os user>` for the command line. Actions:
`init`, `user.add`, `user.groups`, `user.delete`, `cert.issue`, `cert.revoke`.
