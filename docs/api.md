# HTTP API

`mtls serve` answers only the Caddy plugin. Every request except `GET /healthz` must carry
the Caddy token in `X-Mtls-Proxy-Token` (401 otherwise). The plugin adds it in two places
only: its own access-list feed, and the `mtls_panel` site. No other site ever sees it.

## Access-list feed (the plugin)

`GET /caddy/v1/state?since=<version>`

- If the current version differs from `since` (or `since` is missing), answers at once.
- Otherwise waits up to 25 s for a change, then answers `204 No Content`.

```json
{
  "version": 42,
  "ca": "-----BEGIN CERTIFICATE-----\n...",
  "entries": [
    { "fingerprint": "<sha256 of the certificate DER, lowercase hex>",
      "username": "alice", "groups": ["dev", "ops"], "not_after": 1827000000 }
  ]
}
```

Only live certificates are listed (not revoked, not expired).

## Panel API

Panel requests also carry `X-Mtls-Username`, set by the plugin from the client
certificate. The server looks the user up in its database on every request (403 if
unknown) and takes the groups from there, never from a header.

Everything under `/api/` except `GET /api/me` requires the caller to be in `sudo` (403).

Writes (`POST`, `PUT`, `DELETE`) must be same-origin (`Sec-Fetch-Site`/`Origin`, checked
with Go's `http.CrossOriginProtection`) and `POST`/`PUT` must send `Content-Type:
application/json`. Errors are `{"error": "..."}` with 400 (invalid input), 403, 404, 409
(exists, or a rule: root can't be deleted or leave `sudo`), 415, 500.

Times are RFC 3339 UTC strings.

| Method and path | Body | Answer |
|---|---|---|
| `GET /api/me` | | `{username, groups[], sudo}` |
| `GET /api/users` | | `[User]` |
| `POST /api/users` | `{name, groups[]}` | `201 User` |
| `GET /api/users/{name}` | | `User` + `certs: [Cert]` |
| `PUT /api/users/{name}/groups` | `{groups[]}` | `User` |
| `DELETE /api/users/{name}` | | `204` (the user's certificates go with them) |
| `POST /api/users/{name}/certs` | `{label?, days?, csr?, modern?}` | `201 {cert: Cert, p12?, password?, filename}` |
| `GET /api/certs[?user=name]` | | `[Cert]`, newest first |
| `GET /api/certs/{serial}` | | `Cert` (with `pem`) |
| `POST /api/certs/{serial}/revoke` | `{}` | `Cert` |
| `GET /api/groups` | | `[{name, members[]}]` |
| `GET /api/audit[?limit=200]` | | `[{id, at, actor, action, target, detail}]`, newest first |
| `GET /api/ca` | | `{subject, not_before, not_after, fingerprint, pem}` |

```text
User = {name, groups[], created_at, created_by, live_certs}
Cert = {serial, username, label, fingerprint, not_before, not_after, created_at,
        created_by, revoked_at | null, revoked_by?, status: "live"|"revoked"|"expired", pem?}
```

Issuing without `csr` makes a key on the server and returns it once as a base64 PKCS#12
(`p12`) with its one-time `password`; the key is not kept. With `csr` (PEM), only the
request's public key is used and the answer has no `p12`. `days` defaults to 365 (max
825), `label` is an optional device name (same rules as user names), `modern` picks
AES-256 PKCS#12 instead of the macOS/iOS-compatible 3DES.

Names (users, groups, labels): 1-64 characters of `A-Z a-z 0-9 -`, starting with a letter
or digit, unique case-insensitively.

Audit actors are panel usernames, or `cli:<os user>` for the command line. Actions:
`init`, `user.add`, `user.groups`, `user.delete`, `cert.issue`, `cert.revoke`.
