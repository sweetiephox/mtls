import type { NextConfig } from "next"

// The panel is a static export: `mtls serve` embeds `out/` (copied to
// internal/web/dist by the Makefile) and serves it, with /api/* on the same
// origin. There is no Node server at runtime, so nothing here may need one:
// no route handlers, no proxy.ts, no headers/rewrites (the Go server sets the
// security headers and a per-page CSP hashed from each page's inline scripts).
const nextConfig: NextConfig = {
  output: "export",
  // /users/ → users/index.html, which is what the Go handler looks up.
  trailingSlash: true,
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  // Otherwise `next dev` writes a lone frontend/AGENTS.md; the note it carries
  // (read node_modules/next/dist/docs, this Next differs from older ones) is in
  // README.md, and agent instructions live in the repository root.
  agentRules: false,
}

export default nextConfig
