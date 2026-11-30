/**
 * The mtls panel API (docs/api.md in the repository root), typed once.
 *
 * Everything is same-origin `/api/*`, served by `mtls serve` behind the Caddy
 * plugin: no proxy of our own, no server-side fetching (the panel is a static
 * export). Errors are `{"error": "..."}`; they become an `ApiError` whose
 * message is the server's own words, so the UI can show them as they are.
 */
import { ApiError, OUTCOME_UNKNOWN, segment } from "@/lib/api"

export { ApiError } from "@/lib/api"

export type Me = { username: string; groups: string[]; sudo: boolean }

export type User = {
  name: string
  groups: string[]
  created_at: string
  created_by: string
  live_certs: number
  /** Bumps on every group change; sent back with an edit to detect a newer one. */
  revision: number
}

export type CertStatus = "live" | "revoked" | "expired"

export type Cert = {
  serial: string
  username: string
  label: string
  fingerprint: string
  not_before: string
  not_after: string
  created_at: string
  created_by: string
  revoked_at: string | null
  revoked_by?: string
  status: CertStatus
  pem?: string
}

export type UserDetail = User & { certs: Cert[] }

export type Group = { name: string; members: string[] }

export type AuditEntry = {
  id: number
  at: string
  actor: string
  action: string
  target: string
  detail: string
}

export type CaInfo = {
  subject: string
  not_before: string
  not_after: string
  fingerprint: string
  pem: string
}

export type IssueInput = { label?: string; days?: number; modern?: boolean }

export type Issued = {
  cert: Cert
  /** base64 PKCS#12, only when the server made the key. */
  p12?: string
  password?: string
  filename: string
}

/** `GET /api/overview`: three counts and when Caddy last polled the feed. */
export type Overview = {
  users: number
  live_certs: number
  groups: number
  /** RFC 3339; null when Caddy hasn't polled since `mtls serve` started. */
  feed_last_poll_at: string | null
}

/** An audit page: up to `limit` entries with `id < before`, newest first. */
export type AuditQuery = { limit?: number; before?: number }

const TIMEOUT_MS = 30_000

/** Statuses after which a write may or may not have happened. */
const NO_ANSWER = new Set([0, 408, 504])

/**
 * A 403 from any call: the caller's permissions may have changed (demoted,
 * or the user is gone). The panel gate listens and re-checks `/api/me`.
 */
const forbiddenListeners = new Set<() => void>()
export function onForbidden(listener: () => void): () => void {
  forbiddenListeners.add(listener)
  return () => {
    forbiddenListeners.delete(listener)
  }
}

/**
 * What a call's 2xx body must be: `json` (a JSON value, checked by the
 * caller where it matters) or `empty` (204, or a body nobody reads).
 */
type Expect = "json" | "empty"

/** A write's 2xx whose answer can't be trusted: it may have been done. */
const unknownAfterSuccess = (status: number, detail?: unknown) =>
  new ApiError(status, OUTCOME_UNKNOWN, detail, true)

/**
 * fetch('/api' + path), JSON in and out. Writes always send
 * `Content-Type: application/json` (the server refuses anything else) and a
 * body (`{}` when there is nothing to say).
 *
 * A 2xx body is only accepted as the endpoint defines it: an empty body
 * where JSON is expected, an unreadable body or one that isn't JSON is an
 * error, and on a write an outcome-unknown error (the server did answer
 * 2xx, so the change may well have been made).
 */
async function call<T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  {
    body,
    signal,
    expect = "json",
  }: { body?: unknown; signal?: AbortSignal; expect?: Expect } = {}
): Promise<T> {
  const write = method !== "GET"
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: write
        ? { "Content-Type": "application/json", Accept: "application/json" }
        : { Accept: "application/json" },
      body:
        method === "POST" || method === "PUT"
          ? JSON.stringify(body ?? {})
          : undefined,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
  } catch {
    const error = signal?.aborted
      ? new ApiError(499, "The request was cancelled.")
      : timeout.aborted
        ? new ApiError(408, "The request took too long.")
        : new ApiError(0, "Could not reach the server.")
    throw write && NO_ANSWER.has(error.status)
      ? new ApiError(error.status, OUTCOME_UNKNOWN, undefined, true)
      : error
  }

  let text: string | null
  try {
    text = await response.text()
  } catch {
    text = null // the body was lost on the way (reset, abort, timeout)
  }
  let json: unknown = undefined
  if (text) {
    try {
      json = JSON.parse(text)
    } catch {
      // Not JSON: a proxy's error page. Handled below.
    }
  }

  if (!response.ok) {
    if (response.status === 403)
      for (const listener of forbiddenListeners) listener()
    const said =
      json && typeof json === "object" && "error" in json
        ? String((json as { error: unknown }).error).trim()
        : ""
    const message =
      said ||
      `${response.status} ${response.statusText}`.trim() ||
      "The request failed."
    if (write && NO_ANSWER.has(response.status))
      throw new ApiError(response.status, OUTCOME_UNKNOWN, json, true)
    throw new ApiError(response.status, message, json)
  }
  if (expect === "empty") return undefined as T
  if (json === undefined) {
    if (write) throw unknownAfterSuccess(response.status)
    throw new ApiError(
      response.status,
      text === null
        ? "The server’s answer was cut off."
        : "The server sent a response that isn’t JSON."
    )
  }
  return json as T
}

/** Go encodes an empty list as null; the UI always wants an array. */
const list = <T>(value: T[] | null | undefined): T[] => value ?? []
const user = <U extends User>(u: U): U => ({
  ...u,
  groups: list(u.groups),
  revision: typeof u.revision === "number" ? u.revision : 0,
})

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)
const filled = (value: unknown): value is string =>
  typeof value === "string" && value !== ""

/**
 * The answer to an issue request, or null when it isn't one the panel can
 * use: a certificate with a serial and, when the server made the key (no
 * CSR), the .p12, its password and a file name.
 */
export function parseIssued(value: unknown, withCsr = false): Issued | null {
  if (!isObject(value) || !isObject(value.cert)) return null
  const cert = value.cert
  if (!filled(cert.serial) || !filled(cert.username)) return null
  if (!withCsr) {
    if (
      !filled(value.p12) ||
      !filled(value.password) ||
      !filled(value.filename)
    )
      return null
  }
  return value as Issued
}

/** A write's answer that must name a record: otherwise its outcome is unknown. */
function record<T>(value: T, key: string): T {
  if (!isObject(value) || !filled(value[key])) throw unknownAfterSuccess(200)
  return value
}

export const api = {
  me: async (signal?: AbortSignal) => {
    const me = await call<Me>("GET", "/me", { signal })
    return { ...me, groups: list(me.groups) }
  },
  overview: (signal?: AbortSignal) =>
    call<Overview>("GET", "/overview", { signal }),
  users: async (signal?: AbortSignal) =>
    list(await call<User[]>("GET", "/users", { signal })).map(user),
  user: async (name: string, signal?: AbortSignal) => {
    const detail = user(
      await call<UserDetail>("GET", `/users/${segment(name)}`, { signal })
    )
    return { ...detail, certs: list(detail.certs) }
  },
  createUser: async (name: string, groups: string[]) =>
    user(
      record(
        await call<User>("POST", "/users", { body: { name, groups } }),
        "name"
      )
    ),
  /**
   * Replace a user's groups. `revision` is the one the editor loaded: a
   * stale one gets a 409 instead of overwriting a newer change.
   */
  setGroups: async (name: string, groups: string[], revision?: number) =>
    user(
      record(
        await call<User>("PUT", `/users/${segment(name)}/groups`, {
          body: revision === undefined ? { groups } : { groups, revision },
        }),
        "name"
      )
    ),
  deleteUser: (name: string) =>
    call<void>("DELETE", `/users/${segment(name)}`, { expect: "empty" }),
  /**
   * Issue a certificate with a key made on the server. Anything but a
   * complete answer after a 2xx is outcome-unknown: it may have been issued.
   */
  issue: async (name: string, input: IssueInput) => {
    const answer = await call<unknown>(
      "POST",
      `/users/${segment(name)}/certs`,
      { body: input }
    )
    const issued = parseIssued(answer)
    if (!issued) throw unknownAfterSuccess(201, answer)
    return issued
  },
  certs: async (username?: string, signal?: AbortSignal) =>
    list(
      await call<Cert[]>(
        "GET",
        username ? `/certs?user=${encodeURIComponent(username)}` : "/certs",
        { signal }
      )
    ),
  /** The body is exactly `{}`. */
  revoke: async (serial: string) =>
    record(
      await call<Cert>("POST", `/certs/${segment(serial)}/revoke`, {
        body: {},
      }),
      "serial"
    ),
  groups: async (signal?: AbortSignal) =>
    list(await call<Group[]>("GET", "/groups", { signal })).map((g) => ({
      ...g,
      members: list(g.members),
    })),
  audit: async ({ limit, before }: AuditQuery = {}, signal?: AbortSignal) => {
    const params = new URLSearchParams()
    if (limit) params.set("limit", String(limit))
    if (before !== undefined) params.set("before", String(before))
    const qs = params.toString()
    return list(
      await call<AuditEntry[]>("GET", qs ? `/audit?${qs}` : "/audit", {
        signal,
      })
    )
  },
  ca: (signal?: AbortSignal) => call<CaInfo>("GET", "/ca", { signal }),
}

/** The one line an operator reads for a failed call: the server's own words. */
export function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return "Something went wrong. Retry, or reload the page."
}
