"use client"

import * as React from "react"
import { cn } from "cn"

function Table({ className, ...props }: React.ComponentProps<"table">) {
  // Local edit: a table wider than its frame scrolls inside it
  // (DESIGN.md §5): then the frame is focusable and named (arrow keys
  // scroll it) and its right edge fades while more columns are hidden.
  const ref = React.useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = React.useState<"none" | "more" | "end">("none")
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      const wide = el.scrollWidth - el.clientWidth > 1
      setScroll(
        !wide
          ? "none"
          : el.scrollLeft + el.clientWidth < el.scrollWidth - 1
            ? "more"
            : "end"
      )
    }
    update()
    el.addEventListener("scroll", update, { passive: true })
    if (typeof ResizeObserver === "undefined")
      return () => el.removeEventListener("scroll", update)
    const observer = new ResizeObserver(update)
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => {
      el.removeEventListener("scroll", update)
      observer.disconnect()
    }
  }, [])
  const scrolls = scroll !== "none"
  return (
    <div
      ref={ref}
      data-slot="table-container"
      role={scrolls ? "region" : undefined}
      aria-label={
        scrolls
          ? `${props["aria-label"] ?? "Table"}, scrolls sideways`
          : undefined
      }
      tabIndex={scrolls ? 0 : undefined}
      className={cn(
        "relative w-full overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        scroll === "more" && "scroll-fade-x"
      )}
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-sm", className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      // In the collapsed-border model each cell owns half of its borders,
      // so the header row's 1px bottom rule takes 0.5px off the bottom of
      // its 36px: half a pixel of top padding puts the labels back on the
      // centre line. (A transparent top border did that before, but half of
      // it lay outside the table, leaving a 0.5px unfilled strip between the
      // surface's top edge and the header fill.)
      className={cn("bg-table-tint [&_th]:pt-[0.5px]", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-table-tint font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

/**
 * No hover by default (≠ shadcn): only a row that opens something lights up,
 * and it says so with `row-host` + a RowLink (components/kit/row-link.tsx,
 * DESIGN.md › Rows that open). A plain row is not a target.
 */
function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b transition-colors has-[[aria-expanded=true]]:bg-table-tint data-[state=selected]:bg-muted",
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-9 px-3 text-left align-middle text-xs font-medium whitespace-nowrap text-muted-foreground first:pl-4 last:pr-4 [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  )
}

/**
 * Regular rows are 44px including the row's 1px border-b (DESIGN.md §6, §10
 * Anchors): the 1px border takes one pixel of the row, and the 24px line
 * (the chip line) sits in the middle of the other 43 (`--row-pad-y`, derived
 * in kit.css, the same above and below), so in a middle-aligned row
 * every item sits on the row's centre. Top-aligned
 * (multiline) rows add `leading-6` (ListTable does) so every cell's FIRST
 * line is that 24px line and shares one centre line, whatever is on it.
 * A cell holding a RowMenu (⋯) is always middle-aligned.
 */
function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "h-(--row-h) px-3 pt-(--row-pad-top) pb-(--row-pad-bottom) align-middle whitespace-nowrap first:pl-4 last:pr-4 has-[[data-slot=row-menu]]:align-middle! [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
