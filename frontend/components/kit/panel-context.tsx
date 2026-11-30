"use client"

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react"

type PanelContextValue = {
  /**
   * The server's `now` (ISO), fetched once by the panel layout. "Today",
   * relative ages and slot times are measured against it, so the server
   * render and hydration agree. null: `useNow` falls back to the browser
   * clock once hydrated (never during the server render).
   */
  now: string | null
  /** Breadcrumb names for path segments, set by pages (SetCrumb). */
  crumbs: Record<string, string>
  setCrumb: (segment: string, label: string | null) => void
}

const PanelContext = createContext<PanelContextValue>({
  now: null,
  crumbs: {},
  setCrumb: () => {},
})

/**
 * Mounted once by the panel's layout, around AppShell:
 *
 *   <PanelProvider now={new Date().toISOString()}>
 *     <AppShell breadcrumb={<PanelBreadcrumb groups={nav} home="/" />} …>
 */
export function PanelProvider({
  now = null,
  children,
}: {
  now?: string | null
  children: React.ReactNode
}) {
  const [crumbs, setCrumbs] = useState<Record<string, string>>({})
  // Stable, so a page's SetCrumb effect runs once per label, not per change.
  const setCrumb = useCallback((segment: string, label: string | null) => {
    setCrumbs((current) => {
      if (label === null) {
        if (!(segment in current)) return current
        const next = { ...current }
        delete next[segment]
        return next
      }
      return current[segment] === label
        ? current
        : { ...current, [segment]: label }
    })
  }, [])
  const value = useMemo<PanelContextValue>(
    () => ({ now, crumbs, setCrumb }),
    [now, crumbs, setCrumb]
  )
  return <PanelContext value={value}>{children}</PanelContext>
}

// The browser clock for a panel without a server `now`: one shared minute
// tick. Read through useSyncExternalStore, whose server snapshot is null, so
// the server render and hydration both see null and agree; the client
// re-renders with the clock right after.
let clientNow: string | null = null
const clockListeners = new Set<() => void>()
let clockTimer: ReturnType<typeof setInterval> | null = null
function subscribeClock(listener: () => void) {
  if (!clockListeners.size) {
    clientNow = new Date().toISOString()
    clockTimer = setInterval(() => {
      clientNow = new Date().toISOString()
      for (const l of clockListeners) l()
    }, 60_000)
  }
  clockListeners.add(listener)
  return () => {
    clockListeners.delete(listener)
    if (!clockListeners.size && clockTimer) {
      clearInterval(clockTimer)
      clockTimer = null
    }
  }
}
const readClock = () => clientNow ?? (clientNow = new Date().toISOString())
const serverClock = () => null

/**
 * The panel's `now` as ISO: the server's (PanelProvider `now`), else the
 * browser clock after hydration (ticking each minute). null during the server
 * render and hydration when the provider has none: the formatters then print
 * "—" for relative times instead of reading Date.now() in render.
 */
export function useNow(): string | null {
  const now = useContext(PanelContext).now
  const clock = useSyncExternalStore(
    now === null ? subscribeClock : noSubscribe,
    readClock,
    serverClock
  )
  return now ?? clock
}
const noSubscribe = () => () => {}

export const usePanel = () => useContext(PanelContext)
