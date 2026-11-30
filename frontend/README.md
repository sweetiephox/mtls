# mtls panel

The admin panel embedded in `mtls serve`: a Next.js 16 **static export** built on
[ui-kit](https://github.com/sweetiephox/ui-kit) (its theme, `components/kit`, `components/ui`,
hooks and design rules; `DESIGN.md` in the kit is the style schema).

`npm run build` writes `out/`; `make ui` in the repository root copies it to
`internal/web/dist/`, which the Go binary embeds. There is no Node server at runtime:

- no route handlers, `proxy.ts`, rewrites or server-side fetching; every page is static HTML
  and fetches `/api/*` (same origin, `docs/api.md`) from the browser (`lib/mtls-api.ts`);
- no dynamic route segments: a record is a query parameter (`/users/view?name=alice`), read
  with `useSearchParams` inside `<Suspense>`;
- no inline scripts added at runtime: the Go server allows exactly the inline scripts in each
  built page by hash (`internal/web`); fonts are bundled from npm, nothing comes from a CDN.

This Next.js version differs from older ones: read `node_modules/next/dist/docs/` (after
`npm ci`) rather than going from memory, especially for static export.

## Layout

| Path | What |
|---|---|
| `app/(panel)/` | the pages: overview, `users` (+ `new`, `view`, `issue`), `groups`, `certs`, `audit` |
| `app/not-found.tsx` | `404.html`, which the Go server answers unknown paths with |
| `components/mtls/` | the panel's own components: the `/api/me` gate and shell, views, tables, forms |
| `lib/mtls-api.ts` | the typed API client (`{"error": ...}` → `ApiError` with the server's message) |
| `lib/statuses.ts`, `lib/entities.ts`, `lib/names.ts` | certificate states, user links, the name rule |
| `components/kit`, `components/ui`, `hooks`, the rest of `lib`, `app/*.css` | copied from ui-kit, only the files the panel uses; change them upstream |
| `scripts/dev-proxy.mjs` | development stand-in for Caddy (below) |

## Developing

The API needs the Caddy token and an identity on every request, which a browser can't add.
`scripts/dev-proxy.mjs` stands in for Caddy's `mtls_panel` site on `127.0.0.1`: it adds the
token and a fixed certificate fingerprint (the identity Caddy forwards), takes `/api` from
`mtls serve` and pages from `next dev`. Whoever reaches its port is that certificate's user,
so never expose it.

```bash
# a local mtls (see the root README for init), e.g. on 127.0.0.1:17443
MTLS_DATA=<data dir> MTLS_PASSPHRASE_FILE=<file> mtls serve -listen 127.0.0.1:17443
mtls caddy-token -data <data dir> > <token file>

mtls cert issue root -label dev -data <data dir> -out <p12 file>   # if root has no live certificate
mtls cert list -user root -json -data <data dir>                   # copy a live one's "fingerprint"

npm ci
npm run dev                               # next dev on :3000
MTLS_SERVER=http://127.0.0.1:17443 MTLS_TOKEN_FILE=<token file> \
  MTLS_DEV_FINGERPRINT=<fingerprint> \
  PANEL_DEV_URL=http://127.0.0.1:3000 npm run proxy   # open http://127.0.0.1:3001
```

`MTLS_DEV_FINGERPRINT` picks the identity: the user owning that live certificate. A user
outside `sudo` sees the "only members of sudo" screen; a revoked or expired certificate
gets 403. Leave `PANEL_DEV_URL` out to look at the panel embedded in the
binary instead of `next dev`.

## Checks

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

`tests/` holds the kit's design-rule tests (no clickable text, no native selects, …), which
apply to the panel's own code too, and the panel's own: the one-time credential handoff
(`issue-handoff`) and the group editor (`groups-input`). CI runs all four checks.

## Icons

`app/icon.png` (64 px, rounded) and `app/apple-icon.png` (180 px) are lucide's `key-round`,
the same icon as `kitConfig.icon`, on the yellow tile. Regenerate them after changing either:
`node scripts/make-icons.mjs`.
