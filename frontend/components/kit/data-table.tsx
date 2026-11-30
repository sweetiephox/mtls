"use client"

import { useMemo, useState } from "react"

import {
  columnFilteringFeature,
  columnVisibilityFeature,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_includesString,
  globalFilteringFeature,
  metaHelper,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_datetime,
  sortFn_text,
  tableFeatures,
  useTable,
  type ColumnDef,
  type PaginationState,
  type RowData,
  type SortingState,
  type ColumnVisibilityState,
} from "@tanstack/react-table"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"

import { BulkBar } from "@/components/kit/bulk-bar"
import { TableToolbar } from "@/components/kit/columns-menu"
import { RowLink } from "@/components/kit/row-link"
import { SelectCell, SelectHead } from "@/components/kit/row-select"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  shownFromOf,
  useColumnVisibility,
  type ColumnOption,
} from "@/hooks/use-column-visibility"
import type { RowSelection } from "@/hooks/use-row-selection"
import { offPage, type BulkContext } from "@/lib/selection"
import { cn } from "@/lib/utils"
import { SortHead } from "@/components/kit/sort-head"
import { safeHref } from "@/lib/safe-href"

/**
 * The feature set every list table uses (TanStack Table v9 registers
 * features explicitly). Build columns against it:
 *
 *   const columns: Columns<FleetNode> = [{ accessorKey: "name", header: "Node" }]
 */
export const tableKit = tableFeatures({
  rowSortingFeature,
  columnFilteringFeature,
  globalFilteringFeature,
  rowPaginationFeature,
  columnVisibilityFeature,
  sortedRowModel: createSortedRowModel(),
  filteredRowModel: createFilteredRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    basic: sortFn_basic,
    datetime: sortFn_datetime,
    text: sortFn_text,
  },
  filterFns: { includesString: filterFn_includesString },
  columnMeta: metaHelper<{
    align?: "start" | "end"
    className?: string
    /** The Columns menu's name for it, when `header` isn't a plain string. */
    label?: string
    /** false: always shown (the name column). Same as `enableHiding: false`. */
    hideable?: boolean
  }>(),
})

export type TableKit = typeof tableKit
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- columns hold mixed value types
export type Columns<TData extends RowData> = ColumnDef<TableKit, TData, any>[]

const HIDDEN_TOKEN = /(^|\s)hidden(\s|$)/

/**
 * The Columns menu's entries for a column set: every column with an `id` or
 * `accessorKey` and a name (`meta.label`, else a string `header`). Columns
 * with neither (the row-menu column) are not listed and always show.
 */
export function columnOptionsOf<TData extends RowData>(
  columns: Columns<TData>
): ColumnOption[] {
  return columns.flatMap((column) => {
    const id =
      column.id ??
      ("accessorKey" in column && typeof column.accessorKey === "string"
        ? column.accessorKey
        : undefined)
    const label =
      column.meta?.label ??
      (typeof column.header === "string" ? column.header : undefined)
    if (!id || !label) return []
    return [
      {
        id,
        label,
        hideable:
          column.meta?.hideable !== false && column.enableHiding !== false,
        shownFrom: shownFromOf(column.meta?.className),
      },
    ]
  })
}

/** TanStack's visibility state for a set of hidden ids. */
export function visibilityState(
  hidden: ReadonlySet<string>
): ColumnVisibilityState {
  return Object.fromEntries([...hidden].map((id) => [id, false]))
}

/** The pagination state for a new page size: the page holding the old first row. */
export function resizedPage(
  current: PaginationState,
  pageSize: number
): PaginationState {
  const first = current.pageIndex * current.pageSize
  return { pageIndex: Math.floor(first / pageSize), pageSize }
}

/** Whether a column's className hides it at some width (`hidden md:table-cell`). */
export function hiddenByWidth(className: string | undefined) {
  return HIDDEN_TOKEN.test(className ?? "")
}

/**
 * The list table every panel has: bordered, sortable headers, client-side
 * filter and pagination, rows that open a detail page as a whole, and an
 * empty row that says what to do.
 *
 * - `rowHref` makes each row one target (DESIGN.md › Rows that
 *   open): `row-host` (hover, pointer) plus a `RowLink` stretched over the
 *   row, named by `rowLabel`. Tab / Enter / ⌘-click / middle-click behave as
 *   on any link; chips and buttons in the cells keep their own click.
 *   Without `rowHref` rows don't light up. (≠ kit: no `onRowClick`.)
 *
 * - Polled data keeps its page: a refresh never jumps back to page 1, and a
 *   page that no longer exists is clamped. Changing the filter goes to page 1.
 * - The search matches columns that allow it; set `enableGlobalFilter: false`
 *   on columns like timestamps whose text would match everything.
 * - Filtering, sorting and paging run in the browser. That covers a few
 *   thousand rows; beyond that, page on the server and render a page at a time.
 *   For 10k+ rows that must scroll as one list, use VirtualTable.
 * - `columnsKey` adds the Columns menu (toolbar, right) and remembers the
 *   choice per key in localStorage; `meta.hideable: false` keeps a column.
 *   `toolbar` is the left of that row (filter chips, search).
 * - `selection` (useRowSelection) adds a checkbox column; `bulkActions`
 *   renders the BulkBar while rows are selected. Needs `getRowId`.
 */
export function DataTable<TData extends RowData>({
  columns,
  data,
  globalFilter = "",
  getRowId,
  loading = false,
  rowHref,
  rowLabel,
  pageSize = 10,
  initialSorting = [],
  empty,
  columnsKey,
  defaultHidden,
  toolbar,
  selection,
  bulkActions,
  selectionNoun,
  selectLabel,
  className,
}: {
  columns: Columns<TData>
  data: TData[]
  /** Text matched against every column that allows global filtering. */
  globalFilter?: string
  /** A stable id per row (the resource name), so rows keep identity across polls. */
  getRowId?: (row: TData) => string
  /** First load: skeleton rows instead of the empty row. */
  loading?: boolean
  /** Makes each row open this URL as a whole (a link over the row). */
  rowHref?: (row: TData) => string
  /** The row link's accessible name ("Open ams-edge-01"); default "Open row". */
  rowLabel?: (row: TData) => string
  pageSize?: number
  initialSorting?: SortingState
  empty: React.ReactNode
  /** Remember the Columns menu's choice under this key (and show the menu). */
  columnsKey?: string
  /** Hidden until the reader shows them. */
  defaultHidden?: readonly string[]
  /** The toolbar's left side: filter chips, a search box. */
  toolbar?: React.ReactNode
  selection?: RowSelection
  /** The BulkBar's actions for the selected ids. */
  bulkActions?: (
    ids: readonly string[],
    /** `offPage`: the selected ids not on this page (name them in the confirm). */
    context: BulkContext
  ) => React.ReactNode
  /** "3 nodes selected". */
  selectionNoun?: { one: string; other: string }
  /** The row checkbox's name; default "Select row". */
  selectLabel?: (row: TData) => string
  className?: string
}) {
  const columnOptions = useMemo(() => columnOptionsOf(columns), [columns])
  const visibility = useColumnVisibility(
    columnsKey ?? null,
    columnOptions,
    defaultHidden
  )
  const columnVisibility = useMemo(
    () => visibilityState(visibility.hidden),
    [visibility.hidden]
  )
  const [sorting, setSorting] = useState<SortingState>(initialSorting)
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize,
  })
  // A new filter starts from page 1 (adjusting state during render).
  const [filterSeen, setFilterSeen] = useState(globalFilter)
  if (filterSeen !== globalFilter) {
    setFilterSeen(globalFilter)
    setPagination((current) => ({ ...current, pageIndex: 0 }))
  }
  // A new `pageSize` goes into the table's own state (one pagination state,
  // not a prop for the footer and a stale size for the rows), keeping the
  // first row on screen on the page that now holds it.
  if (pagination.pageSize !== pageSize) {
    setPagination((current) => resizedPage(current, pageSize))
  }

  const table = useTable({
    features: tableKit,
    data,
    columns,
    state: { sorting, globalFilter, pagination, columnVisibility },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getRowId: getRowId ? (row) => getRowId(row) : undefined,
    globalFilterFn: "includesString",
    // Polls hand in a new array every time; that must not reset the page.
    autoResetPageIndex: false,
  })

  const rows = table.getRowModel().rows
  const total = table.getFilteredRowModel().rows.length
  // Everything below reads the table's state, the same the rows came from.
  const { pageIndex, pageSize: size } = pagination
  // Rows went away under the current page (a poll, a delete): clamp.
  const lastPage = Math.max(0, Math.ceil(total / size) - 1)
  if (pageIndex > lastPage) {
    setPagination((current) => ({ ...current, pageIndex: lastPage }))
  }
  const from = total === 0 ? 0 : pageIndex * size + 1
  const to = Math.min(total, (pageIndex + 1) * size)
  const pageIds = rows.map((row) => row.id)
  // Selected rows out of sight (other pages): counted in the BulkBar and
  // handed to bulkActions, so the confirm can say the action reaches them.
  const offPageIds = selection ? offPage(selection.ids, pageIds) : []
  const span = table.getVisibleLeafColumns().length + (selection ? 1 : 0)

  return (
    <div
      data-slot="data-table"
      className={cn("grid gap-3", className)}
      onKeyDown={(event) => {
        // Esc clears the selection from the table or the bar (not from a
        // field, nor a menu in a portal, which isn't inside this element).
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          !selection?.count ||
          !event.currentTarget.contains(event.target as Node) ||
          (event.target as HTMLElement).closest("input,textarea")
        )
          return
        event.preventDefault()
        selection.clear()
      }}
    >
      {toolbar || columnsKey ? (
        <TableToolbar visibility={columnsKey ? visibility : undefined}>
          {toolbar}
        </TableToolbar>
      ) : null}
      <div className="overflow-hidden surface">
        <Table
          tabIndex={-1}
          data-table-home=""
          className="outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <TableHeader>
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id}>
                {selection ? (
                  <SelectHead selection={selection} pageIds={pageIds} />
                ) : null}
                {group.headers.map((header) => {
                  const meta = header.column.columnDef.meta
                  return (
                    <SortHead
                      key={header.id}
                      sorted={header.column.getIsSorted()}
                      align={meta?.align}
                      className={meta?.className}
                      onSort={
                        !header.isPlaceholder && header.column.getCanSort()
                          ? header.column.getToggleSortingHandler()
                          : undefined
                      }
                    >
                      {header.isPlaceholder ? null : (
                        <table.FlexRender header={header} />
                      )}
                    </SortHead>
                  )
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody aria-busy={loading || undefined}>
            {loading && rows.length === 0 ? (
              Array.from({ length: Math.min(size, 6) }, (_, index) => (
                <TableRow key={index}>
                  <TableCell colSpan={span}>
                    <Skeleton className="h-6 w-full" />
                  </TableCell>
                </TableRow>
              ))
            ) : rows.length ? (
              rows.map((row) => {
                const cells = row.getVisibleCells()
                // The row link goes in the first cell that shows at every
                // width (never the checkbox, never a `hidden md:…` column).
                const linkAt = Math.max(
                  0,
                  cells.findIndex(
                    (cell) =>
                      !hiddenByWidth(cell.column.columnDef.meta?.className)
                  )
                )
                // Data-supplied: an off-site href leaves the row unlinked.
                const href = rowHref
                  ? safeHref(rowHref(row.original))
                  : undefined
                return (
                  <TableRow
                    key={row.id}
                    className={cn(href && "row-host")}
                    data-state={
                      selection?.isSelected(row.id) ? "selected" : undefined
                    }
                  >
                    {selection ? (
                      <SelectCell
                        selection={selection}
                        id={row.id}
                        order={pageIds}
                        label={selectLabel?.(row.original) ?? "Select row"}
                      />
                    ) : null}
                    {cells.map((cell, at) => {
                      const meta = cell.column.columnDef.meta
                      return (
                        <TableCell
                          key={cell.id}
                          className={cn(
                            meta?.align === "end" && "text-right",
                            meta?.className
                          )}
                        >
                          {href && at === linkAt ? (
                            <RowLink
                              href={href}
                              label={rowLabel?.(row.original) ?? "Open row"}
                            />
                          ) : null}
                          <table.FlexRender cell={cell} />
                        </TableCell>
                      )
                    })}
                  </TableRow>
                )
              })
            ) : (
              <TableRow>
                <TableCell
                  colSpan={span}
                  className="h-28 text-center whitespace-normal text-muted-foreground"
                >
                  {empty}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {total > size ? (
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums" aria-live="polite">
            {from}–{to} of {total}
          </span>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              <ChevronLeftIcon data-icon="inline-start" aria-hidden />
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
            >
              Next
              <ChevronRightIcon data-icon="inline-end" aria-hidden />
            </Button>
          </div>
        </div>
      ) : null}
      {selection && bulkActions ? (
        <BulkBar
          count={selection.count}
          noun={selectionNoun}
          onClear={selection.clear}
          offPage={offPageIds.length}
          notice={
            selection.clearedByReset ? "Selection cleared: filter changed" : ""
          }
        >
          {bulkActions(selection.ids, { offPage: offPageIds })}
        </BulkBar>
      ) : null}
    </div>
  )
}
