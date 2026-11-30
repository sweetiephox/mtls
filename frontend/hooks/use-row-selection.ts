"use client"

import { useCallback, useMemo, useRef, useState } from "react"

import {
  pageState,
  prune,
  toggleOne,
  togglePage,
  toggleRange,
  type PageState,
} from "@/lib/selection"

export type RowSelection = {
  /** Selected ids (pruned to `rowIds` when given). */
  ids: readonly string[]
  count: number
  isSelected: (id: string) => boolean
  /**
   * One row's checkbox. `range` (Shift held) selects from the last clicked
   * row to this one, in `order` (the ids on screen, top to bottom).
   */
  toggle: (
    id: string,
    checked: boolean,
    options?: { range?: boolean; order?: readonly string[] }
  ) => void
  /** The header checkbox for the rows on screen. */
  pageState: (pageIds: readonly string[]) => PageState
  togglePage: (pageIds: readonly string[]) => void
  /** Replace the selection (after a bulk action: `clear()`, or keep failures). */
  set: (ids: readonly string[]) => void
  clear: () => void
  /**
   * The last change was a `resetKey` change that dropped a non-empty
   * selection (a filter or search changed). BulkBar says so politely:
   * "Selection cleared: filter changed". False again after any other change.
   */
  clearedByReset?: boolean
}

/**
 * Selection state for DataTable / ListTable (rules in `lib/selection.ts`).
 * The page owns it, so the bulk bar's actions can read it:
 *
 *   const selection = useRowSelection({ resetKey: `${query}|${state}`, rowIds })
 *   <DataTable selection={selection} bulkActions={(ids) => …} … />
 *
 * - `resetKey`: anything the filter is made of; a change clears.
 * - `rowIds`: every row id the table has (client tables). Selected ids not in
 *   it are dropped from `ids` and `count` (a row polled away). Leave it out
 *   for server-paged tables, whose other pages are unknown.
 */
export function useRowSelection({
  resetKey = "",
  rowIds,
}: { resetKey?: string; rowIds?: readonly string[] } = {}): RowSelection {
  const [selected, setSelected] = useState<ReadonlySet<string>>(EMPTY)
  const anchor = useRef<string | null>(null)

  // A new filter clears the selection (adjusting state during render).
  const [keySeen, setKeySeen] = useState(resetKey)
  const [clearedByReset, setClearedByReset] = useState(false)
  if (keySeen !== resetKey) {
    setKeySeen(resetKey)
    setClearedByReset(selected.size > 0)
    setSelected(EMPTY)
  }

  const ids = useMemo(
    () => (rowIds ? prune(selected, rowIds) : [...selected]),
    [selected, rowIds]
  )
  const live = useMemo(() => new Set(ids), [ids])

  const toggle = useCallback<RowSelection["toggle"]>((id, checked, options) => {
    // Read the anchor now: the updater runs later, after it has moved.
    const from = anchor.current
    const order = options?.range ? options.order : undefined
    setClearedByReset(false)
    setSelected((current) =>
      order
        ? toggleRange(current, order, from, id, checked)
        : toggleOne(current, id, checked)
    )
    anchor.current = id
  }, [])

  return {
    ids,
    count: ids.length,
    isSelected: (id) => live.has(id),
    toggle,
    pageState: (pageIds) => pageState(live, pageIds),
    togglePage: (pageIds) => {
      setClearedByReset(false)
      setSelected(togglePage(live, pageIds))
    },
    set: (next) => {
      setClearedByReset(false)
      setSelected(new Set(next))
    },
    clear: () => {
      anchor.current = null
      setClearedByReset(false)
      setSelected(EMPTY)
    },
    clearedByReset,
  }
}

const EMPTY: ReadonlySet<string> = new Set()
