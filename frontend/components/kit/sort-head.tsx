import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "lucide-react"

import { TableHead } from "@/components/ui/table"
import { cn } from "@/lib/utils"

/**
 * A table's column head, with the sort button when the column sorts
 * (`onSort`): the header text and an arrow for the direction, `aria-sort` on
 * the cell. One for ListTable, DataTable and VirtualTable, so their heads
 * look and read the same.
 */
export function SortHead({
  sorted,
  align,
  className,
  onSort,
  children,
}: {
  /** The column's current direction; falsy when it isn't the sort. */
  sorted?: "asc" | "desc" | false | null
  align?: "start" | "end"
  className?: string
  /** Makes the head a sort button; omit for a plain head. */
  onSort?: (event: React.MouseEvent<HTMLButtonElement>) => void
  children: React.ReactNode
}) {
  return (
    <TableHead
      aria-sort={
        sorted === "asc"
          ? "ascending"
          : sorted === "desc"
            ? "descending"
            : undefined
      }
      className={cn(align === "end" && "text-right", className)}
    >
      {onSort ? (
        <button
          type="button"
          onClick={onSort}
          className={cn(
            "-mx-1.5 inline-flex h-6 items-center gap-1 rounded-md px-1.5 transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
            align === "end" && "flex-row-reverse",
            sorted && "text-foreground"
          )}
        >
          {children}
          {sorted === "asc" ? (
            <ArrowUpIcon className="size-3" aria-hidden />
          ) : sorted === "desc" ? (
            <ArrowDownIcon className="size-3" aria-hidden />
          ) : (
            <ArrowUpDownIcon className="size-3 opacity-60" aria-hidden />
          )}
        </button>
      ) : (
        children
      )}
    </TableHead>
  )
}
