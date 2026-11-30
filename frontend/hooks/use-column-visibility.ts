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
}

export type ColumnVisibility = {
  /** The column ids hidden right now. */
  hidden: ReadonlySet<string>
  isVisible: (id: string) => boolean
  setVisible: (id: string, visible: boolean) => void
  /** Forget the stored choice: back to `defaultHidden`. */
  reset: () => void
  /** A choice is stored (the menu offers "Reset"). */
  customised: boolean
  columns: readonly ColumnOption[]
}

const serverSnapshot = () => null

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
    isVisible: (id) => !hidden.has(id),
    setVisible,
    reset,
    customised: parseHidden(raw) !== null,
    columns,
  }
}

const NONE: readonly string[] = []
