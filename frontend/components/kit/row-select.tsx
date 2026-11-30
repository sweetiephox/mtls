"use client"

import { useRef } from "react"

import { Checkbox } from "@/components/ui/checkbox"
import { TableCell, TableHead } from "@/components/ui/table"
import type { RowSelection } from "@/hooks/use-row-selection"
import { cn } from "@/lib/utils"

/**
 * The selection checkboxes DataTable and ListTable draw when given
 * `selection` (DESIGN.md §7 Tables). Use them directly only in a
 * hand-built table.
 *
 * A row checkbox sits on a hit layer that covers its cell above the row's
 * RowLink (`data-select-hit`, kit.css), so a click near the box never opens
 * the row, and its click doesn't bubble to anything the row listens on. Its
 * own hit area is the ui Checkbox's 40×32 `after:` box, 44×44 on touch
 * screens. Shift+click (or Shift+Space) selects the range from the last row
 * clicked. ↑/↓ move to the checkbox of the row above / below.
 */
export function SelectRowCheckbox({
  selection,
  id,
  order,
  label,
  disabled = false,
}: {
  selection: RowSelection
  id: string
  /** The ids on screen, top to bottom: what a Shift range runs over. */
  order: readonly string[]
  /** "Select ams-edge-01". */
  label: string
  /** The row is from a previous result (ListTable `stale`): not selectable. */
  disabled?: boolean
}) {
  // Pointer-down and key-down come before the toggle, so Shift is known
  // whichever event Base UI reports the change with.
  const shift = useRef(false)
  return (
    <Checkbox
      aria-label={label}
      checked={selection.isSelected(id)}
      disabled={disabled}
      onPointerDown={(event) => {
        shift.current = event.shiftKey
      }}
      // A Shift+click's default mousedown starts a text selection from the
      // last click to this row, highlighting the cells in between. Cancel it
      // and keep the focus the default would have given the box.
      onMouseDown={(event) => {
        if (!event.shiftKey) return
        event.preventDefault()
        event.currentTarget.focus()
      }}
      data-row-select=""
      className="pointer-coarse:after:-inset-x-3.5 pointer-coarse:after:-inset-y-3.5"
      onKeyDown={(event) => {
        shift.current = event.shiftKey
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
        const next = siblingCheckbox(
          event.currentTarget,
          event.key === "ArrowDown" ? 1 : -1
        )
        if (!next) return
        event.preventDefault()
        // Don't let the row's own ↑/↓ (RowLink) move as well.
        event.stopPropagation()
        next.focus()
      }}
      onClick={(event) => event.stopPropagation()}
      onCheckedChange={(checked) => {
        selection.toggle(id, checked, { range: shift.current, order })
        shift.current = false
      }}
    />
  )
}

/** The row checkbox in the row `step` rows away (table row or phone item). */
function siblingCheckbox(from: HTMLElement, step: 1 | -1): HTMLElement | null {
  let row = from.closest("tr, li")
  while (row) {
    row = step === 1 ? row.nextElementSibling : row.previousElementSibling
    const box = row?.querySelector<HTMLElement>("[data-row-select]")
    if (box) return box
  }
  return null
}

/** The header checkbox: every row on screen; indeterminate when some are. */
export function SelectAllCheckbox({
  selection,
  pageIds,
  label = "Select all rows on this page",
  disabled = false,
  className,
}: {
  selection: RowSelection
  pageIds: readonly string[]
  label?: string
  /** The rows are from a previous result (ListTable `stale`). */
  disabled?: boolean
  className?: string
}) {
  const state = selection.pageState(pageIds)
  return (
    <Checkbox
      aria-label={label}
      checked={state === "all"}
      indeterminate={state === "some"}
      disabled={disabled || pageIds.length === 0}
      className={className}
      onCheckedChange={() => selection.togglePage(pageIds)}
    />
  )
}

/** The `<th>` of the selection column. */
export function SelectHead({
  selection,
  pageIds,
  disabled,
  className,
}: {
  selection: RowSelection
  pageIds: readonly string[]
  disabled?: boolean
  className?: string
}) {
  return (
    <TableHead className={cn("w-10 pr-0 [&>*]:align-middle", className)}>
      <SelectAllCheckbox
        selection={selection}
        pageIds={pageIds}
        disabled={disabled}
      />
    </TableHead>
  )
}

/** The `<td>` of the selection column. */
export function SelectCell(props: {
  selection: RowSelection
  id: string
  order: readonly string[]
  label: string
  disabled?: boolean
}) {
  return (
    <TableCell className="w-10 pr-0">
      <span data-select-hit="">
        <SelectRowCheckbox {...props} />
      </span>
    </TableCell>
  )
}
