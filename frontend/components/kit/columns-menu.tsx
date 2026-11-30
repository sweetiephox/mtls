"use client"

import { Columns3Icon, RotateCcwIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  shownFromLabel,
  type ColumnVisibility,
} from "@/hooks/use-column-visibility"
import { cn } from "@/lib/utils"

/**
 * The table toolbar's "Columns" menu: one checkbox item per column, the
 * columns that may not be hidden listed checked and disabled, and Reset when
 * a choice is stored. The menu stays open while you tick, so several columns
 * change in one visit.
 *
 * It hides a column everywhere. A column that is also hidden by width
 * (`hidden md:table-cell`) keeps that: ticked, it still only shows from md.
 * The menu tells the truth about it: below that width the item says "Shown
 * from 768px wide" and the opener counts it with the hidden ones, so the
 * menu, its count and the table agree.
 */
export function ColumnsMenu({
  visibility,
  className,
}: {
  visibility: ColumnVisibility
  className?: string
}) {
  const byWidth = visibility.hiddenByWidth
  const hiddenCount = visibility.hidden.size + (byWidth?.size ?? 0)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          // h-8 (default): it shares the toolbar row with the h-8 search
          // and filters (DESIGN.md §6, one control height per density).
          <Button
            variant="outline"
            className={cn("shrink-0", className)}
            aria-label={
              hiddenCount
                ? `Columns, ${hiddenCount} hidden`
                : "Columns, all shown"
            }
          />
        }
      >
        <Columns3Icon data-icon="inline-start" aria-hidden />
        Columns
        {hiddenCount ? (
          <span className="text-muted-foreground tabular-nums" aria-hidden>
            · {hiddenCount} hidden
          </span>
        ) : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Show columns</DropdownMenuLabel>
          {visibility.columns.map((column) => {
            const narrow =
              column.shownFrom && byWidth?.has(column.id)
                ? shownFromLabel(column.shownFrom)
                : null
            return (
              <DropdownMenuCheckboxItem
                key={column.id}
                checked={visibility.isVisible(column.id)}
                disabled={column.hideable === false}
                closeOnClick={false}
                onCheckedChange={(checked) =>
                  visibility.setVisible(column.id, checked)
                }
              >
                {narrow ? (
                  <span className="grid min-w-0">
                    <span>{column.label}</span>
                    <span className="text-xs text-muted-foreground">
                      {narrow}
                    </span>
                  </span>
                ) : (
                  column.label
                )}
              </DropdownMenuCheckboxItem>
            )
          })}
        </DropdownMenuGroup>
        {visibility.customised ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={visibility.reset}>
              <RotateCcwIcon aria-hidden />
              Reset columns
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The row above a table: the page's filters on the left (`children`), the
 * Columns menu on the right. Tables render it when given `toolbar` or
 * `columnsKey`. `menuClassName` hides the menu where the table gives way to
 * a phone list that has no columns (`max-sm:hidden`).
 */
export function TableToolbar({
  visibility,
  menuClassName,
  children,
}: {
  visibility?: ColumnVisibility
  menuClassName?: string
  children?: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
        {children}
      </div>
      {visibility ? (
        <ColumnsMenu
          visibility={visibility}
          className={cn("ml-auto", menuClassName)}
        />
      ) : null}
    </div>
  )
}
