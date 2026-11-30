import { RowLink } from "@/components/kit/row-link"
import { safeHref } from "@/lib/safe-href"
import { cn } from "@/lib/utils"

/** A labelled figure. Use in a row of 2–5, inside a Card or a bordered grid. */
export function Stat({
  label,
  value,
  hint,
  href: rawHref,
  hrefLabel,
  className,
}: {
  label: string
  value: React.ReactNode
  /** One short line under the value: a delta, a unit, a comparison. */
  hint?: React.ReactNode
  /** Opens the filtered list behind the number: the whole cell is the link
   *  (hover fill, pointer, inset focus ring; no chevron, DESIGN.md › Rows
   *  that open). Same-origin paths only (`safeHref`); anything else
   *  renders the stat without a link. */
  href?: string
  /** The link's accessible name, e.g. "Open today's critical runs". */
  hrefLabel?: string
  className?: string
}) {
  // Data-supplied: an off-site or malformed href renders as a plain stat.
  const href = safeHref(rawHref)
  return (
    <div
      data-badge-size="regular"
      className={cn(
        // gap-1: the one label → value gap (DESIGN.md §7 Data display). min-w-0: a
        // long value never widens its column past the strip's share.
        "grid min-w-0 content-start gap-1",
        // Opaque fill (the strip's hairlines show through a translucent one).
        href &&
          "relative cursor-pointer transition-colors hover:bg-[color-mix(in_oklab,var(--muted)_50%,var(--card))] has-[[data-row-link]:focus-visible]:bg-[color-mix(in_oklab,var(--muted)_50%,var(--card))]",
        className
      )}
    >
      {href ? (
        <RowLink href={href} label={hrefLabel ?? `Open ${label}`} />
      ) : null}
      {/* One line, so every value in a row starts at the same y. */}
      <span
        className="h-4 min-w-0 truncate text-xs leading-4 text-muted-foreground"
        title={label}
      >
        {label}
      </span>
      {/* A value too wide for its cell (a date in a five-stat row) wraps at its spaces,
          even a <Time>, instead of running into the cell's padding and edge. */}
      <span className="min-w-0 text-2xl leading-tight font-semibold tracking-tight text-balance tabular-nums [&_time]:whitespace-normal">
        {value}
      </span>
      {hint ? (
        <span className="text-xs text-muted-foreground">{hint}</span>
      ) : null}
    </div>
  )
}

/**
 * A strip of stats separated by hairlines rather than chopped into cards.
 * Children are <Stat>s; two columns on phones, one row from `sm` up.
 */
export function StatGrid({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "surface-divided grid-cols-2 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none",
        "*:bg-card *:p-4 max-sm:[&>*:last-child:nth-child(odd)]:col-span-2",
        className
      )}
    >
      {children}
    </div>
  )
}
