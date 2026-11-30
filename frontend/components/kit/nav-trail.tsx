"use client"

import { useEffect, useRef, useSyncExternalStore } from "react"
import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { ChevronLeftIcon } from "lucide-react"

import { toastsOnPageChange } from "@/components/ui/toast"
import { panelStorageKey } from "@/lib/utils"

/*
 * The in-app trail (DESIGN.md §7 Shell and navigation): "← Back to …" retraces the
 * journey instead of always jumping to the section list. NavTrailRecorder
 * (mounted once in the shell) keeps a small stack of the pages visited in
 * this tab; BackButton uses the page you came from when there is one, and
 * the static parent (`back`) otherwise (a deep link, a reload).
 *
 * - Same pathname, new search (filters, tabs): the top entry is updated,
 *   not pushed, so filtering a list never adds steps.
 * - Arriving at the page just below the top (browser Back, or this button)
 *   pops, so the trail follows the history instead of cycling.
 */

type Entry = { path: string; url: string; title: string }
export type TrailEntry = Entry

// Per panel (panelStorageKey): two panels on one origin keep separate trails.
const KEY = panelStorageKey("trail")
const LIMIT = 30
let trail: Entry[] = []
let loaded = false
const listeners = new Set<() => void>()

function load() {
  if (loaded || typeof window === "undefined") return
  loaded = true
  // A typed URL, a bookmark or a link from another site starts a new
  // journey: "Back to" then means the parent, not some earlier visit.
  let sameOrigin = false
  try {
    sameOrigin =
      !!document.referrer &&
      new URL(document.referrer).origin === window.location.origin
  } catch {
    sameOrigin = false
  }
  if (!sameOrigin) {
    trail = []
    return
  }
  try {
    const raw = window.sessionStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (Array.isArray(parsed))
      trail = parsed.filter(
        (e): e is Entry =>
          !!e &&
          typeof e.path === "string" &&
          typeof e.url === "string" &&
          typeof e.title === "string"
      )
  } catch {
    trail = []
  }
}

function save(next: Entry[]) {
  trail = next.slice(-LIMIT)
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(trail))
  } catch {
    // Private mode / storage off: the trail lives for this page load only.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const snapshot = () => {
  load()
  return trail
}
// One stable empty array: a fresh [] per call loops useSyncExternalStore.
const NO_ENTRIES: Entry[] = []
const serverSnapshot = (): Entry[] => NO_ENTRIES

/**
 * The page's own title: the first part of `document.title`, before the
 * layout template's " · <section> · <product>" suffixes.
 */
function pageTitle() {
  return document.title.split(" · ")[0]?.trim() ?? ""
}

function visit(path: string, url: string) {
  load()
  const top = trail[trail.length - 1]
  const below = trail[trail.length - 2]
  if (top && top.path === path) {
    save([...trail.slice(0, -1), { ...top, url }])
  } else if (below && below.path === path) {
    save([...trail.slice(0, -2), { ...below, url }])
  } else {
    save([...trail, { path, url, title: "" }])
  }
}

/**
 * The URL changed without a navigation (history.replaceState: a filter, a
 * sort, a search typed on the page). Next doesn't always re-render the
 * recorder for that, so the writer tells the trail: the top entry, if it is
 * this page, takes the new URL, and "Back to …" returns with those filters.
 * `useSearchState` calls it after every write; call it after your own
 * replaceState.
 */
export function syncTrailUrl() {
  if (typeof window === "undefined") return
  load()
  const path = window.location.pathname
  const url = path + window.location.search
  const top = trail[trail.length - 1]
  if (top && top.path === path && top.url !== url)
    save([...trail.slice(0, -1), { ...top, url }])
}

function retitle(path: string) {
  const top = trail[trail.length - 1]
  if (!top || top.path !== path) return
  const title = pageTitle()
  if (title && title !== top.title)
    save([...trail.slice(0, -1), { ...top, title }])
}

/*
 * Scroll memory: the page scroller is #main, not the window, so
 * Next's own scroll restoration does nothing and every return to a long list
 * landed at the top. Each URL's #main.scrollTop is kept (sessionStorage);
 * coming back to it (browser Back / Forward, or BackButton) restores it once
 * the list has rendered tall enough, and focuses the row link of the page
 * you left. Any other navigation starts at the top (ShellScrollReset).
 */
const SCROLL_KEY = panelStorageKey("scroll")
let positions: Record<string, number> = {}
let positionsLoaded = false
/** When popstate or a BackButton click asked the next arrival to restore. */
let restoreAt = 0
const askRestore = () => {
  restoreAt = Date.now()
}

function loadPositions() {
  if (positionsLoaded || typeof window === "undefined") return
  positionsLoaded = true
  try {
    const raw = window.sessionStorage.getItem(SCROLL_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (parsed && typeof parsed === "object")
      positions = parsed as Record<string, number>
  } catch {
    positions = {}
  }
}

function savePositions() {
  try {
    const keys = Object.keys(positions)
    // Keep it small: the last 60 URLs.
    if (keys.length > 60)
      for (const k of keys.slice(0, keys.length - 60)) delete positions[k]
    window.sessionStorage.setItem(SCROLL_KEY, JSON.stringify(positions))
  } catch {
    // storage off: memory for this page load only
  }
}

const currentUrl = () => window.location.pathname + window.location.search

function useScrollMemory(url: string, pathname: string) {
  const left = useRef<string | null>(null)
  // Record #main's position for the current URL.
  useEffect(() => {
    loadPositions()
    let frame = 0
    // Captured on the document: #main may not exist yet when the recorder
    // mounts (it streams in with the shell) and scroll events don't bubble.
    const onScroll = (event: Event) => {
      const main = event.target
      if (!(main instanceof HTMLElement) || main.id !== "main" || frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        positions[currentUrl()] = main.scrollTop
        savePositions()
      })
    }
    const onPop = askRestore
    document.addEventListener("scroll", onScroll, {
      passive: true,
      capture: true,
    })
    window.addEventListener("popstate", onPop)
    return () => {
      document.removeEventListener("scroll", onScroll, { capture: true })
      window.removeEventListener("popstate", onPop)
      window.cancelAnimationFrame(frame)
    }
  }, [])
  // Arriving: restore when this is a way back.
  useEffect(() => {
    const from = left.current
    left.current = pathname
    // Only an arrival right after the way back was taken (a hash-only
    // popstate must not make a later link click restore).
    // 10s, not less: a slow backend can take seconds to render the list, and
    // the reader scrolling, touching or typing stops the restore anyway.
    if (Date.now() - restoreAt > 10_000) return
    restoreAt = 0
    loadPositions()
    const target = positions[url] ?? 0
    const main = document.getElementById("main")
    if (!main) return
    let tries = 0
    let stopped = false
    const stop = () => {
      stopped = true
    }
    // The reader scrolling meanwhile wins.
    main.addEventListener("wheel", stop, { passive: true, once: true })
    main.addEventListener("touchstart", stop, { passive: true, once: true })
    window.addEventListener("keydown", stop, { once: true })
    // Back on the list: the row you left gets focus (keyboard users carry
    // on there). The list may still be its loading skeleton when the
    // position is reached (a 0 scroll is reached at once), so keep looking
    // for the row until the page has rows, and only then give up.
    const rowLeft = () =>
      Array.from(
        main.querySelectorAll<HTMLAnchorElement>("a[data-row-link]")
      ).find(
        (a) =>
          new URL(a.href, window.location.href).pathname === from &&
          // A list may draw a row twice (table and phone cards): the shown one.
          a.getClientRects().length > 0
      )
    const hasRows = () => !!main.querySelector("a[data-row-link]")
    let scrolled = false
    const timer = window.setInterval(() => {
      tries++
      if (stopped || tries > 200) return finish()
      if (!scrolled) {
        if (main.scrollHeight - main.clientHeight + 1 < target) return
        main.scrollTo({ top: target })
        scrolled = true
      }
      if (!from) return finish()
      const row = rowLeft()
      if (row) {
        // The shell put focus on the h1 meanwhile; the row wins, unless
        // the reader has moved it somewhere else.
        const active = document.activeElement
        if (
          !active ||
          active === document.body ||
          active === main ||
          active.tagName === "H1"
        )
          row.focus({ preventScroll: true })
        return finish()
      }
      // Rows are there but not this one (another page of the list): done.
      if (hasRows() && tries > 4) finish()
    }, 50)
    function finish() {
      window.clearInterval(timer)
      main?.removeEventListener("wheel", stop)
      main?.removeEventListener("touchstart", stop)
      window.removeEventListener("keydown", stop)
    }
    return () => window.clearInterval(timer)
  }, [url, pathname])
}

/** Mount once inside the shell: records every in-app page this tab visits. */
export function NavTrailRecorder() {
  const pathname = usePathname()
  const search = useSearchParams().toString()
  const firstPath = useRef(true)
  useScrollMemory(search ? `${pathname}?${search}` : pathname, pathname)
  useEffect(() => {
    if (firstPath.current) {
      firstPath.current = false
      return
    }
    toastsOnPageChange()
  }, [pathname])
  useEffect(() => {
    const url = search ? `${pathname}?${search}` : pathname
    visit(pathname, url)
    // The title lands with the page's metadata, a moment after the URL.
    const timers = [150, 800, 2000].map((ms) =>
      window.setTimeout(() => retitle(pathname), ms)
    )
    return () => timers.forEach((t) => window.clearTimeout(t))
  }, [pathname, search])
  return null
}

/**
 * What a trail entry was, for "Back to …": the page's own title (its
 * `metadata.title`, before the template's suffix), else "previous page".
 * Give detail pages a title that says what they are ("Node ams-edge-01"), and
 * the button reads "Back to Node ams-edge-01".
 */
export function trailLabel(entry: { path: string; title: string }) {
  return entry.title.split(" · ")[0]?.trim() || "previous page"
}

/**
 * "‹ <where you came from>": the previous page of this tab's trail when
 * there is one (with its filters), else `fallback` (the parent list). A
 * quiet link: muted, darker on hover; its name is "Back to …".
 */
export function BackButton({
  fallback,
}: {
  fallback: { href: string; label: string }
}) {
  const pathname = usePathname()
  const entries = useSyncExternalStore(subscribe, snapshot, serverSnapshot)
  // Right after a client navigation the recorder hasn't run yet: the top
  // is still the page we came from.
  // A create form is never a way back: after "Create" the form is gone
  // (the new page replaced it), so skip `/new` pages for the one before.
  const back = entries.filter(
    (e, i) =>
      !(i === entries.length - 1 && e.path === pathname) &&
      !/\/new\/?$/.test(e.path)
  )
  const prev = back[back.length - 1]
  const fallbackPath = fallback.href.split(/[?#]/)[0]
  const target = !prev
    ? fallback
    : prev.path === fallbackPath
      ? { href: prev.url, label: fallback.label }
      : { href: prev.url, label: trailLabel(prev) }
  return (
    // A quiet way back (DESIGN.md §7): plain muted text with a chevron, the
    // one text link in the kit; it darkens on hover.
    // eslint-disable-next-line no-restricted-syntax -- the back link is the documented exception to "no clickable text"
    <Link
      href={target.href}
      aria-label={`Back to ${target.label}`}
      title={`Back to ${target.label}`}
      // A way back: the list returns at the place you left it.
      onClick={askRestore}
      className="-ml-1 inline-flex w-fit max-w-full min-w-0 items-center gap-0.5 rounded-md px-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <ChevronLeftIcon className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 truncate">{target.label}</span>
    </Link>
  )
}

/**
 * The pages this tab visited, oldest first (`{ path, url, title }`), for
 * the command palette's "Recent". Empty on the server and on a first load.
 */
export function useTrailEntries(): readonly TrailEntry[] {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot)
}
