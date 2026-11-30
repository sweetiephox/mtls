/**
 * The browser-side fetch wrapper every panel uses to talk to its backend.
 *
 * The browser calls same-origin `/api/*`. The panel's own route handler
 * (`app/api/[...path]/route.ts`) forwards that to `BACKEND_URL`, so the
 * access proxy needs one upstream and the backend never faces the browser.
 *
 * A project builds its typed client once, over a `Fetcher`, so the browser
 * (`request`, through /api) and Server Components (`backend` in
 * lib/server-api.ts, straight to BACKEND_URL) share one surface:
 *
 *   export function createApi(fetch: Fetcher) {
 *     return {
 *       nodes: (q: NodesQuery, init?: RequestInit) =>
 *         fetch<Page<FleetNode>>(`/nodes${query(q)}`, init),
 *       pause: (name: string) =>
 *         fetch<void>(`/nodes/${segment(name)}/pause`, { method: "POST" }),
 *     }
 *   }
 *   export const api = createApi(request)           // lib/api.ts
 *   export const serverApi = createApi(backend)     // lib/server-api.ts
 */

export const API_PREFIX = "/api"

// No sign-in here. A panel for people sits behind an mTLS proxy: it checks the
// client certificate before any request reaches the app, so there is no login
// page, no session and no sign-out. A 401 from the backend is just an error.

/** What a typed client is built over: `request` (browser) or `backend` (server). */
export type Fetcher = <T>(path: string, init?: RequestOptions) => Promise<T>

type QueryValue =
  string | number | boolean | null | undefined | readonly (string | number)[]

/**
 * A query string from filters: empty values are left out, lists are joined
 * with commas. `query({ q: "", state: ["failed", "missed"] })` → "?state=failed%2Cmissed".
 */
export function query(params: Record<string, QueryValue>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue
    if (Array.isArray(value)) {
      if (value.length) search.set(key, value.join(","))
      continue
    }
    search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ""
}

const TIMEOUT_MS = 60_000

export class ApiError extends Error {
  status: number
  /** The raw `detail` from the body, for per-field errors (see fieldErrors). */
  detail: unknown
  /**
   * A write (any method but GET and HEAD) that got no usable answer: no
   * connection answer (0), a timeout (408) or the proxy's 504, or a success
   * status whose body broke off or isn't JSON (`status` is then the 2xx). The
   * backend may have done it (after a 2xx, it almost surely did). Never retry
   * it blindly: reload and look first (ConfirmDialog refuses).
   */
  outcomeUnknown: boolean

  constructor(
    status: number,
    message: string,
    detail?: unknown,
    outcomeUnknown = false
  ) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.detail = detail
    this.outcomeUnknown = outcomeUnknown
  }
}

/** What an operator reads when a write got no answer (ApiError.outcomeUnknown). */
export const OUTCOME_UNKNOWN =
  "No answer from the backend: this may or may not have been done. Reload and check before trying again."

/** `error` as an outcome-unknown write: same status, OUTCOME_UNKNOWN as its text. */
function unknownOutcome(error: ApiError): ApiError {
  return new ApiError(error.status, OUTCOME_UNKNOWN, error.detail, true)
}

/** Statuses that, on a write, leave its outcome unknown. */
const NO_ANSWER = new Set([0, 408, 504])

type ValidationItem = { loc?: unknown; msg?: unknown }

function validationItems(detail: unknown): ValidationItem[] {
  return Array.isArray(detail)
    ? detail.filter(
        (item): item is ValidationItem => !!item && typeof item === "object"
      )
    : []
}

function fieldName(loc: unknown): string {
  return Array.isArray(loc)
    ? loc.filter((part) => part !== "body").join(".")
    : ""
}

/**
 * Turns a FastAPI error body into one readable line. Handles the plain
 * `{"detail": "…"}` form and the 422 validation array
 * (`[{"loc": ["body", "interval"], "msg": "…"}]`). Empty strings count as
 * missing, so an error never renders as nothing.
 */
export function formatDetail(detail: unknown, fallback: string): string {
  if (typeof detail === "string") return detail.trim() || fallback
  if (Array.isArray(detail)) {
    const lines = validationItems(detail)
      .map(({ loc, msg }) => {
        if (typeof msg !== "string") return null
        const where = fieldName(loc)
        return where ? `${where}: ${msg}` : msg
      })
      .filter(Boolean)
    return lines.length ? lines.join("; ") : fallback
  }
  if (detail && typeof detail === "object" && "detail" in detail) {
    return formatDetail((detail as { detail: unknown }).detail, fallback)
  }
  return fallback
}

/** A 422 split by where a form can show it (`fieldErrors(error, fields)`). */
export type FieldErrors<K extends string> = {
  /** One message per known field, for its `FieldError`. */
  fields: Partial<Record<K, string>>
  /**
   * Everything no field shows, one line each, for the save bar
   * (`FormBar errors`): a form-level message ("Edit conflict…"), or a
   * `loc` the form has no field for ("limits: …").
   */
  other: string[]
}

/**
 * A 422's messages keyed by field, for showing each under its input.
 *
 * - `fieldErrors(error, ["interval", "tags"])`: what a form uses. A message
 *   lands on its field, a nested one (`tags.0`) on its first segment's field;
 *   the rest goes to `other`, so nothing the server said is dropped.
 * - `fieldErrors(error)`: every field-like `loc` by its dotted path
 *   (`.interval` → "must be at least 60"); form-level messages are not in it.
 *
 * Not a 422: no fields and nothing in `other` (the caller shows the error).
 */
export function fieldErrors(error: unknown): Record<string, string>
export function fieldErrors<K extends string>(
  error: unknown,
  fields: readonly K[]
): FieldErrors<K>
export function fieldErrors<K extends string>(
  error: unknown,
  fields?: readonly K[]
): Record<string, string> | FieldErrors<K> {
  const apiError =
    error instanceof ApiError && error.status === 422 ? error : null
  const items = apiError ? validationItems(apiError.detail) : []
  if (!fields) {
    const out: Record<string, string> = {}
    for (const { loc, msg } of items) {
      const where = fieldName(loc)
      if (where && typeof msg === "string" && !(where in out)) out[where] = msg
    }
    return out
  }
  const known = new Set<string>(fields)
  const result: FieldErrors<K> = { fields: {}, other: [] }
  if (!apiError) return result
  for (const { loc, msg } of items) {
    if (typeof msg !== "string" || !msg.trim()) continue
    const where = fieldName(loc)
    const field = known.has(where) ? where : where.split(".")[0]
    if (known.has(field) && !(field in result.fields)) {
      result.fields[field as K] = msg
    } else if (!result.other.includes(where ? `${where}: ${msg}` : msg)) {
      result.other.push(where ? `${where}: ${msg}` : msg)
    }
  }
  // A 422 whose detail is one plain message (or nothing readable).
  if (!items.length) result.other.push(apiError.message)
  return result
}

/** Path segments may contain dots, colons and slashes: encode every one. */
export const segment = (value: string) => encodeURIComponent(value)

/**
 * `timeoutMs` overrides the 60s default for calls known to run long (a
 * synchronous job the backend finishes before it answers). A timeout ends in
 * an ApiError with status 408.
 */
export type RequestOptions = RequestInit & { timeoutMs?: number }

export async function request<T>(
  path: string,
  options?: RequestOptions
): Promise<T> {
  const { timeoutMs = TIMEOUT_MS, ...init } = options ?? {}
  const method = (init.method ?? "GET").toUpperCase()
  const write = method !== "GET" && method !== "HEAD"
  const headers = new Headers(init.headers)
  // JSON only for JSON: FormData and Blob bodies set their own type.
  if (typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }
  // The caller's signal (usePoll's abort) and the timeout both apply.
  const signal = init.signal
    ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs)

  let response: Response
  try {
    response = await fetch(`${API_PREFIX}${path}`, {
      credentials: "same-origin",
      ...init,
      headers,
      signal,
    })
  } catch (caught) {
    const error = toApiError(caught, init.signal)
    throw write && NO_ANSWER.has(error.status) ? unknownOutcome(error) : error
  }

  if (!response.ok) {
    let detail: unknown = undefined
    try {
      detail = (await response.json()).detail
    } catch {
      // Not JSON (a proxy's HTML page, or no body at all).
    }

    // HTTP/2 has no status text, so fall back to the status code.
    const fallback =
      `${response.status} ${response.statusText}`.trim() ||
      "The request failed."
    const error = new ApiError(
      response.status,
      formatDetail(detail, fallback),
      detail
    )
    throw write && NO_ANSWER.has(response.status)
      ? unknownOutcome(error)
      : error
  }

  if (response.status === 204) return undefined as T
  return decodeBody<T>(response, write, init.signal)
}

/**
 * A success response's JSON. The status is in, so a write was accepted: a
 * body that breaks off (connection lost, timeout, cancelled) or isn't JSON
 * leaves it done but unconfirmed, an outcome-unknown ApiError carrying the
 * 2xx, never an ordinary error a dialog would let the operator retry.
 */
export async function decodeBody<T>(
  response: Response,
  write: boolean,
  callerSignal?: AbortSignal | null
): Promise<T> {
  try {
    const text = await response.text()
    return (text ? JSON.parse(text) : undefined) as T
  } catch (caught) {
    const error =
      caught instanceof SyntaxError
        ? new ApiError(
            response.status,
            "The server sent a response that isn’t JSON."
          )
        : toApiError(caught, callerSignal)
    if (!write) throw error
    throw new ApiError(response.status, OUTCOME_UNKNOWN, error.detail, true)
  }
}

function toApiError(caught: unknown, callerSignal?: AbortSignal | null) {
  if (caught instanceof ApiError) return caught
  if (callerSignal?.aborted)
    return new ApiError(499, "The request was cancelled.")
  if (caught instanceof DOMException && caught.name === "TimeoutError") {
    return new ApiError(408, "The request took too long.")
  }
  return new ApiError(0, "Could not reach the server.")
}

/** BACKEND_URL + path, refusing anything that would leave BACKEND_URL. */
export function backendUrl(base: string, path: string): URL {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new ApiError(400, `invalid backend path ${JSON.stringify(path)}`)
  }
  const root = new URL(`${base.replace(/\/$/, "")}/`)
  const url = new URL(path.slice(1), root)
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) {
    throw new ApiError(400, `invalid backend path ${JSON.stringify(path)}`)
  }
  return url
}

// ── operator copy for a failure ───────────────────────────────────────────

/** What an operator reads when the backend can't be reached. */
export const BACKEND_DOWN =
  "Couldn’t get data from the backend. The panel is fine: retry, or check the backend."

/**
 * One line an operator can act on, for anything a request or a render threw:
 *
 * - a write that got no answer (ApiError.outcomeUnknown): OUTCOME_UNKNOWN;
 * - an ApiError the backend answered (a 404, a 409, a 422): its own words;
 * - the backend unreachable, timing out or answering 5xx: BACKEND_DOWN;
 * - a Server Component's error (it carries a `digest`; in production its
 *   message is a generic one): BACKEND_DOWN, since a server render in a
 *   panel fails on its backend;
 * - anything else (a client-side bug): a plain line, not its message.
 *
 * Never a framework's own text ("Minified React error #441 …"). Show the
 * `digest` separately, as ErrorState's `reference`.
 */
export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.outcomeUnknown) return OUTCOME_UNKNOWN
    if (error.status === 408)
      return "The backend took too long to answer. Retry, or check the backend."
    if (error.status === 0 || error.status >= 500) return BACKEND_DOWN
    return error.message.trim() || BACKEND_DOWN
  }
  if (error instanceof Error && "digest" in error) return BACKEND_DOWN
  return "Something on this page failed. Retry, or reload the page."
}
