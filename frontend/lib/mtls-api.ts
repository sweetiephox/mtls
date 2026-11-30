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

const TIMEOUT_MS = 30_000

/** Statuses after which a write may or may not have happened. */
const NO_ANSWER = new Set([0, 408, 504])

/**
 * fetch('/api' + path), JSON in and out. Writes always send
 * `Content-Type: application/json` (the server refuses anything else) and a
 * body (`{}` when there is nothing to say).
 */
async function call<T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  { body, signal }: { body?: unknown; signal?: AbortSignal } = {}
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

  const text = await response.text().catch(() => "")
  let json: unknown = undefined
  if (text) {
    try {
      json = JSON.parse(text)
    } catch {
      // Not JSON: a proxy's error page. Handled below.
    }
  }

  if (!response.ok) {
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
  if (response.status === 204 || !text) return undefined as T
  if (json === undefined)
    throw new ApiError(
      response.status,
      "The server sent a response that isn’t JSON."
    )
  return json as T
}

/** Go encodes an empty list as null; the UI always wants an array. */
const list = <T>(value: T[] | null | undefined): T[] => value ?? []
const user = <U extends User>(u: U): U => ({ ...u, groups: list(u.groups) })

export const api = {
  me: async (signal?: AbortSignal) => {
    const me = await call<Me>("GET", "/me", { signal })
    return { ...me, groups: list(me.groups) }
  },
  users: async (signal?: AbortSignal) =>
    list(await call<User[]>("GET", "/users", { signal })).map(user),
  user: async (name: string, signal?: AbortSignal) => {
    const detail = user(
      await call<UserDetail>("GET", `/users/${segment(name)}`, { signal })
    )
    return { ...detail, certs: list(detail.certs) }
  },
  createUser: async (name: string, groups: string[]) =>
    user(await call<User>("POST", "/users", { body: { name, groups } })),
  setGroups: async (name: string, groups: string[]) =>
    user(
      await call<User>("PUT", `/users/${segment(name)}/groups`, {
        body: { groups },
      })
    ),
  deleteUser: (name: string) => call<void>("DELETE", `/users/${segment(name)}`),
  issue: (name: string, input: IssueInput) =>
    call<Issued>("POST", `/users/${segment(name)}/certs`, { body: input }),
  certs: async (username?: string, signal?: AbortSignal) =>
    list(
      await call<Cert[]>(
        "GET",
        username ? `/certs?user=${encodeURIComponent(username)}` : "/certs",
        { signal }
      )
    ),
  revoke: (serial: string) =>
    call<Cert>("POST", `/certs/${segment(serial)}/revoke`, { body: {} }),
  groups: async (signal?: AbortSignal) =>
    list(await call<Group[]>("GET", "/groups", { signal })).map((g) => ({
      ...g,
      members: list(g.members),
    })),
  audit: async (limit?: number, signal?: AbortSignal) =>
    list(
      await call<AuditEntry[]>(
        "GET",
        limit ? `/audit?limit=${limit}` : "/audit",
        { signal }
      )
    ),
  ca: (signal?: AbortSignal) => call<CaInfo>("GET", "/ca", { signal }),
}

/** The one line an operator reads for a failed call: the server's own words. */
export function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return "Something went wrong. Retry, or reload the page."
}
