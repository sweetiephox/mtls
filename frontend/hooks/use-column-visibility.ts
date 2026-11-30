"use client"

import { useCallback, useMemo, useSyncExternalStore } from "react"

import {
  effectiveHidden,
  parseHidden,
  readColumnPrefs,
  subscribeColumnPrefs,
  writeColumnPrefs,
} from "@/lib/column-prefs"

export type ColumnOption = {
  id: string
  /** What the Columns menu calls it ("Region"). */
  label: string
  /** false: always shown, listed checked and disabled (the name column). */
  hideable?: boolean
  /**
   * The breakpoint its className shows it from (`hidden xl:table-cell` →
   * "xl"): narrower than that it is hidden whatever the menu says, and the
   * menu says so. `shownFromOf(className)` reads it.
   */
  shownFrom?: Breakpoint
}

export type Breakpoint = "sm" | "md" | "lg" | "xl" | "2xl"

/** Tailwind's default breakpoints (the kit doesn't change them). */
export const BREAKPOINT_WIDTH: Record<Breakpoint, string> = {
  sm: "40rem",
  md: "48rem",
  lg: "64rem",
  xl: "80rem",
  "2xl": "96rem",
}
const BREAKPOINT_PX: Record<Breakpoint, number> = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  "2xl": 1536,
}

/** "From 1280px wide": a width-hidden column's line in the Columns menu. */
export function shownFromLabel(breakpoint: Breakpoint) {
  return `Shown from ${BREAKPOINT_PX[breakpoint]}px wide`
}

/**
 * The breakpoint a responsive className shows a column from: `hidden
 * md:table-cell` → "md"; undefined when nothing hides it by width.
 */
export function shownFromOf(
  className: string | undefined
): Breakpoint | undefined {
  if (!className || !/(^|\s)hidden(\s|$)/.test(className)) return undefined
  const match =
    /(?:^|\s)(sm|md|lg|xl|2xl):(?:table-cell|block|flex|grid|inline|inline-flex|contents)(?:\s|$)/.exec(
      className
    )
  return match ? (match[1] as Breakpoint) : undefined
}

export type ColumnVisibility = {
  /** The column ids hidden by the reader's choice (or `defaultHidden`). */
  hidden: ReadonlySet<string>
  /**
   * Chosen as shown, but hidden at this window width by their className
   * (`shownFrom`). Empty on the server and until hydration. The menu counts
   * them as hidden and says from which width they show.
   */
  hiddenByWidth?: ReadonlySet<string>
  isVisible: (id: string) => boolean
  setVisible: (id: string, visible: boolean) => void
  /** Forget the stored choice: back to `defaultHidden`. */
  reset: () => void
  /** A choice is stored (the menu offers "Reset"). */
  customised: boolean
  columns: readonly ColumnOption[]
}

const serverSnapshot = () => null
const noWidths = () => ""

function subscribeToWidth(onChange: () => void) {
  window.addEventListener("resize", onChange)
  return () => window.removeEventListener("resize", onChange)
}

/** The breakpoints the window is narrower than, as a key ("lg\nxl"). */
function narrowerThan(breakpoints: string) {
  if (!breakpoints || typeof window.matchMedia !== "function") return ""
  return breakpoints
    .split("\n")
    .filter(
      (bp) =>
        !window.matchMedia(`(min-width: ${BREAKPOINT_WIDTH[bp as Breakpoint]})`)
          .matches
    )
    .join("\n")
}

/**
 * The column choice for one table, persisted under `tableKey`
 * (`lib/column-prefs.ts`). The server render and the first client render use
 * `defaultHidden`; the stored choice applies right after hydration, so the
 * markup always matches (useSyncExternalStore's server snapshot).
 *
 * DataTable, ListTable and VirtualTable call this for you when given
 * `columnsKey`; call it yourself for a hand-built table and pass the result
 * to `<ColumnsMenu visibility={…} />`.
 */
export function useColumnVisibility(
  /** null: no persistence and no menu; every column shows. */
  tableKey: string | null,
  columns: readonly ColumnOption[],
  defaultHidden: readonly string[] = NONE
): ColumnVisibility {
  const raw = useSyncExternalStore(
    subscribeColumnPrefs,
    () => (tableKey === null ? null : readColumnPrefs(tableKey)),
    serverSnapshot
  )
  // Primitive keys, so a fresh `columns` array per render doesn't recompute.
  const hideableKey = columns
    .filter((c) => c.hideable !== false)
    .map((c) => c.id)
    .join("\n")
  const defaultsKey = defaultHidden.join("\n")
  const hiddenList = useMemo(
    () =>
      effectiveHidden(
        parseHidden(raw),
        defaultsKey ? defaultsKey.split("\n") : [],
        hideableKey ? hideableKey.split("\n") : []
      ),
    [raw, defaultsKey, hideableKey]
  )
  const hidden = useMemo(() => new Set(hiddenList), [hiddenList])

  // Columns whose className hides them at this width, chosen or not.
  const breakpoints = [
    ...new Set(columns.flatMap((c) => (c.shownFrom ? [c.shownFrom] : []))),
  ].join("\n")
  const narrow = useSyncExternalStore(
    subscribeToWidth,
    () => narrowerThan(breakpoints),
    noWidths
  )
  const widthKey = columns
    .filter(
      (c) =>
        c.shownFrom &&
        narrow.split("\n").includes(c.shownFrom) &&
        !hidden.has(c.id)
    )
    .map((c) => c.id)
    .join("\n")
  const hiddenByWidth = useMemo(
    () => new Set(widthKey ? widthKey.split("\n") : []),
    [widthKey]
  )

  const setVisible = useCallback(
    (id: string, visible: boolean) => {
      if (tableKey === null) return
      const next = new Set(hiddenList)
      if (visible) next.delete(id)
      else next.add(id)
      writeColumnPrefs(tableKey, [...next])
    },
    [hiddenList, tableKey]
  )
  const reset = useCallback(() => {
    if (tableKey !== null) writeColumnPrefs(tableKey, null)
  }, [tableKey])

  return {
    hidden,
    hiddenByWidth,
    isVisible: (id) => !hidden.has(id),
    setVisible,
    reset,
    customised: parseHidden(raw) !== null,
    columns,
  }
}

const NONE: readonly string[] = []
