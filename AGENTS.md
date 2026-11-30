# mtls: agent and contributor notes

A client-certificate authority for Caddy: one Go binary (`cmd/mtls`: CLI + `serve`) with an
embedded panel (`frontend/`, a Next.js static export built on ui-kit), and a Caddy plugin
(`caddy/`, its own Go module). Read `README.md` for the model and `docs/api.md` for the
HTTP contract. `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` are identical copies: change all
three in the same commit (CI checks).

## The model (keep it this small)

- Users and their groups. No roles, no inheritance, no machine/human split. Groups exist
  only through their members.
- `root` (created by `init`) can't be deleted and never leaves `sudo`. Members of `sudo`
  administer everything; others only see `GET /api/me`.
- Names: `[A-Za-z0-9][A-Za-z0-9-]{0,63}`, unique case-insensitively (`internal/names`).
  The plugin re-validates everything it receives.
- Identity is the SHA-256 fingerprint of the certificate DER. The access list holds live
  certificates only.

## Rules

- **Invariants live in `internal/store`**, so the panel and the CLI can't diverge. Every
  change is one transaction: the change, its audit entry and a version bump.
- **The server trusts only the Caddy token** (`X-Mtls-Proxy-Token`). The panel's caller is
  the live certificate behind `X-Mtls-Fingerprint`, resolved in the database on every
  request and re-checked inside every write; groups always come from the database. The
  plugin strips `X-mTLS-*` from every request on an opted-in host (matched or not), and
  sends the token and fingerprint only to its feed and the `mtls_panel` site.
- **The feed is content-addressed** (`snapshot`), so a restored database is never mistaken
  for the list Caddy already has.
- **A CSR contributes only its public key.** Subject, SANs and extensions are always set by
  `internal/ca`.
- **No private key, `.p12`, passphrase or token ever goes into the repo, a log or a test
  fixture.** Tests make throwaway CAs in temp directories.
- **The plugin depends only on Caddy.** Don't import the root module from `caddy/`: the
  wire format is duplicated on purpose (`caddy/app.go` `wireState` ↔
  `internal/server.State`), and changing one means changing the other and `docs/api.md`.
- **The panel is a static export**: no route handlers, middleware or server-side fetching.
  Inline scripts are allowed by per-page CSP hashes computed at startup (`internal/web`).
- Change the API, `docs/api.md` and the panel together.
- `frontend/scripts/dev-proxy.mjs` (`npm run proxy`) stands in for Caddy in development: it
  listens on 127.0.0.1 and sends every request as `MTLS_DEV_USER` with the token. It is
  development-only; never document it as a way to run the panel. `frontend/go.mod` only
  exists to keep `go ./...` out of `node_modules`.

## Before a commit

```bash
gofmt -l .                       # prints nothing
go vet ./... && go test ./...
(cd caddy && go vet ./... && go test ./...)
make build                       # panel + binary
scripts/e2e.sh bin/mtls <caddy built with xcaddy>   # HTTPS end to end
cmp AGENTS.md CLAUDE.md && cmp AGENTS.md GEMINI.md
```

Panel changes: also `npm run typecheck && npm run lint` in `frontend/` (see its README).
