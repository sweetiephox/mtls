/**
 * Which columns a table shows, remembered per table in localStorage
 * (DESIGN.md §7 Tables). Pure parsing plus a tiny store,
 * so `useColumnVisibility` can read it through `useSyncExternalStore`.
 *
 * - Key: `kit:<panel>:columns:<tableKey>` (`panelStorageKey`, so panels on
 *   one origin don't share choices); value `{"v":1,"hidden":["region"]}`.
 *   A choice stored under the old unprefixed `kit:columns:<tableKey>` is
 *   moved over on first read.
 *   Only hidden ids are kept: a column added later shows by default.
 * - Storage can be missing (SSR), refused (private mode, a SecurityError on
 *   access) or hold anything (an older schema, a hand edit). Every access is
 *   wrapped; a bad value reads as "no choice made" and the table's defaults
 *   apply. When writes fail the choice lives in memory for this page load.
 * - Reads are cached per key and refreshed by the `storage` event, so another
 *   tab's change shows up here too.
 */

import { panelStorageKey } from "@/lib/utils"

export const COLUMN_PREFS_PREFIX = panelStorageKey("columns:")
/** Before 1.3: shared by every panel on the origin. Read once to migrate. */
const LEGACY_PREFIX = "kit:columns:"
const VERSION = 1

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">

/** localStorage, or null when there is none or touching it throws. */
export function safeStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined") return null
    return window.localStorage ?? null
  } catch {
    return null
  }
}

/** A stored value → hidden column ids, or null for "nothing valid stored". */
export function parseHidden(raw: string | null): string[] | null {
  if (!raw) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (
      !value ||
      typeof value !== "object" ||
      (value as { v?: unknown }).v !== VERSION
    )
      return null
    const hidden = (value as { hidden?: unknown }).hidden
    if (!Array.isArray(hidden)) return null
    return [
      ...new Set(hidden.filter((id): id is string => typeof id === "string")),
    ]
  } catch {
    return null
  }
}

export function serializeHidden(hidden: readonly string[]): string {
  return JSON.stringify({ v: VERSION, hidden: [...new Set(hidden)].sort() })
}

/**
 * What the table hides: the stored choice (or the defaults when there is
 * none), minus columns that may not be hidden and ids the table no longer has.
 */
export function effectiveHidden(
  stored: readonly string[] | null,
  defaults: readonly string[],
  hideable: readonly string[]
): string[] {
  const allowed = new Set(hideable)
  return (stored ?? defaults).filter((id) => allowed.has(id))
}

// The store. `undefined` in the cache means "not read yet".
const cache = new Map<string, string | null>()
const listeners = new Set<() => void>()
let listening = false

function notify() {
  for (const listener of listeners) listener()
}

function onStorage(event: StorageEvent) {
  if (event.key === null) cache.clear()
  else if (event.key.startsWith(COLUMN_PREFS_PREFIX))
    cache.set(event.key, event.newValue)
  else return
  notify()
}

export function subscribeColumnPrefs(listener: () => void) {
  listeners.add(listener)
  if (!listening && typeof window !== "undefined") {
    window.addEventListener("storage", onStorage)
    listening = true
  }
  return () => {
    listeners.delete(listener)
    if (listening && listeners.size === 0) {
      window.removeEventListener("storage", onStorage)
      listening = false
    }
  }
}

/** The raw stored string for a table (a stable snapshot: a primitive). */
export function readColumnPrefs(
  tableKey: string,
  storage: StorageLike | null = safeStorage()
): string | null {
  const key = COLUMN_PREFS_PREFIX + tableKey
  if (cache.has(key)) return cache.get(key) ?? null
  let raw: string | null = null
  try {
    raw = storage?.getItem(key) ?? null
    if (raw === null && storage) {
      const legacy = storage.getItem(LEGACY_PREFIX + tableKey)
      if (legacy !== null) {
        storage.setItem(key, legacy)
        storage.removeItem(LEGACY_PREFIX + tableKey)
        raw = legacy
      }
    }
  } catch {
    raw = null
  }
  cache.set(key, raw)
  return raw
}

/** Store a choice (`null` forgets it: back to the table's defaults). */
export function writeColumnPrefs(
  tableKey: string,
  hidden: readonly string[] | null,
  storage: StorageLike | null = safeStorage()
): void {
  const key = COLUMN_PREFS_PREFIX + tableKey
  const raw = hidden === null ? null : serializeHidden(hidden)
  cache.set(key, raw)
  try {
    if (raw === null) storage?.removeItem(key)
    else storage?.setItem(key, raw)
  } catch {
    // Quota or private mode: the choice lasts for this page load (the cache).
  }
  notify()
}

/** Tests only: forget every cached read. */
export function resetColumnPrefsCache() {
  cache.clear()
}
