"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { usePathname, useSearchParams } from "next/navigation"

import { syncTrailUrl } from "@/components/kit/nav-trail"

/**
 * Filters, sort and page that belong in the URL, so Back, reload and shared
 * links restore them. Writes with history.replaceState, which Next keeps in
 * sync with useSearchParams without a navigation (no lost keystrokes, no
 * scroll jump, no history entry per change). Defaults are left out of the URL.
 *
 * Next applies the replaced URL to useSearchParams in a transition, which a
 * busy page can hold back for a moment; the values just written are returned
 * at once (until the URL catches up), so chips and selects never lag.
 *
 * The component reading it must sit inside <Suspense>.
 *
 *   const [params, setParams] = useSearchState({ q: "", state: "all" })
 *   setParams({ q: "ams" })
 */
export function useSearchState<K extends string>(
  defaults: Record<K, string>
): [Record<K, string>, (next: Partial<Record<K, string>>) => void] {
  const search = useSearchParams()
  const pathname = usePathname()
  const latestDefaults = useRef(defaults)
  useEffect(() => {
    latestDefaults.current = defaults
  })

  // Written but not yet visible in useSearchParams; dropped when the URL changes.
  const searchKey = search.toString()
  const [pending, setPending] = useState<{
    key: string
    values: Partial<Record<K, string>>
  } | null>(null)
  const overlay: Partial<Record<K, string>> =
    pending && pending.key === searchKey ? pending.values : {}
  const latestSearch = useRef(searchKey)
  useEffect(() => {
    latestSearch.current = searchKey
  })

  const values = Object.fromEntries(
    (Object.keys(defaults) as K[]).map((key) => [
      key,
      overlay[key] ?? search.get(key) ?? defaults[key],
    ])
  ) as Record<K, string>

  const set = useCallback(
    (next: Partial<Record<K, string>>) => {
      const params = new URLSearchParams(window.location.search)
      const seen = latestSearch.current
      const written: Partial<Record<K, string>> = {}
      for (const [key, value] of Object.entries(next) as [K, string][]) {
        if (
          value === undefined ||
          value === "" ||
          value === latestDefaults.current[key]
        ) {
          params.delete(key)
          written[key] = latestDefaults.current[key]
        } else {
          params.set(key, value)
          written[key] = value
        }
      }
      setPending((p) => ({
        key: seen,
        values: { ...(p && p.key === seen ? p.values : {}), ...written },
      }))
      const qs = params.toString()
      // Keep the entry's state: LeaveGuard marks it, and null would wipe the mark.
      window.history.replaceState(
        window.history.state,
        "",
        qs ? `${pathname}?${qs}` : pathname
      )
      // "Back to …" returns with these filters (the trail's top entry).
      syncTrailUrl()
    },
    [pathname]
  )

  return [values, set]
}
