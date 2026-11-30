#!/usr/bin/env node
// Development only: stands in for Caddy's `mtls_panel` site on 127.0.0.1, so a
// browser without a client certificate can use the panel against a local
// `mtls serve`. Every /api request carries the Caddy token and the fingerprint of
// one live certificate, as Caddy forwards it, so it is that certificate's user.
// Never expose it: whoever reaches its port is that user.
//
//   MTLS_SERVER      the `mtls serve` address, e.g. http://127.0.0.1:17443 (required)
//   MTLS_TOKEN_FILE  a file holding the token (`mtls caddy-token`) (required)
//   MTLS_DEV_FINGERPRINT  the identity: the SHA-256 fingerprint (64 lowercase hex) of a
//                    live certificate, e.g. `mtls cert list -user root -json` → the
//                    `fingerprint` of a live one (required)
//   PANEL_DEV_URL    `next dev`, e.g. http://127.0.0.1:3000: pages come from it, /api
//                    from MTLS_SERVER. Unset: everything from MTLS_SERVER (the
//                    panel embedded in the binary).
//   PORT             where to listen on 127.0.0.1 (default: 3001)
import { readFileSync } from "node:fs"
import http from "node:http"
import net from "node:net"

function need(name) {
  const value = process.env[name]
  if (!value) {
    console.error(
      `dev-proxy: set ${name} (see the top of scripts/dev-proxy.mjs)`
    )
    process.exit(2)
  }
  return value
}

const server = new URL(need("MTLS_SERVER"))
const token = readFileSync(need("MTLS_TOKEN_FILE"), "utf8").trim()
const fingerprint = need("MTLS_DEV_FINGERPRINT").trim().toLowerCase()
if (!/^[0-9a-f]{64}$/.test(fingerprint)) {
  console.error(
    "dev-proxy: MTLS_DEV_FINGERPRINT must be 64 hex characters (a certificate's SHA-256)"
  )
  process.exit(2)
}
const pages = process.env.PANEL_DEV_URL
  ? new URL(process.env.PANEL_DEV_URL)
  : server
const port = Number(process.env.PORT || 3001)

const upstreamFor = (url) =>
  pages === server || url.startsWith("/api/") ? server : pages

/** The client's headers, minus anything it could use to pose as someone. */
function headersFor(req, upstream) {
  const headers = { ...req.headers, host: upstream.host }
  for (const name of Object.keys(headers))
    if (name.toLowerCase().startsWith("x-mtls-")) delete headers[name]
  if (upstream === server) {
    headers["x-mtls-proxy-token"] = token
    headers["x-mtls-fingerprint"] = fingerprint
  }
  return headers
}

const proxy = http.createServer((req, res) => {
  const upstream = upstreamFor(req.url ?? "/")
  const out = http.request(
    {
      host: upstream.hostname,
      port: upstream.port,
      method: req.method,
      path: req.url,
      headers: headersFor(req, upstream),
    },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
    }
  )
  out.on("error", (error) => {
    res.writeHead(502, { "content-type": "application/json" })
    res.end(JSON.stringify({ error: `dev-proxy: ${error.message}` }))
  })
  req.pipe(out)
})

// next dev's hot reload is a WebSocket.
proxy.on("upgrade", (req, socket, head) => {
  const upstream = upstreamFor(req.url ?? "/")
  const conn = net.connect(Number(upstream.port), upstream.hostname, () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`]
    for (const [name, value] of Object.entries(headersFor(req, upstream)))
      for (const v of [value].flat()) lines.push(`${name}: ${v}`)
    conn.write(lines.join("\r\n") + "\r\n\r\n")
    conn.write(head)
    conn.pipe(socket).pipe(conn)
  })
  conn.on("error", () => socket.destroy())
  socket.on("error", () => conn.destroy())
})

proxy.listen(port, "127.0.0.1", () => {
  console.log(
    `dev-proxy: http://127.0.0.1:${port} as ${fingerprint.slice(0, 12)}… → /api ${server.origin}, pages ${pages.origin}`
  )
})
