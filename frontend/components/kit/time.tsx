"use client"

import { useNow } from "@/components/kit/panel-context"
import { ago, day, fullStamp, slot } from "@/lib/format"
import { cn } from "@/lib/utils"

/**
 * A UTC timestamp as the panel prints it, with the exact ISO in a tooltip.
 *
 * - `slot` (default): "3 Nov 09:05", always date and time (one shape per column);
 * - `ago`: "4m ago" against the panel's `now` (PanelProvider);
 * - `day`: "3 Nov"; `stamp`: "2026-11-03 09:05:00Z".
 *
 * Missing → "—" (or `empty`). `precision: "minute"` for a time known only to
 * the minute (a source that drops seconds): the tooltip then reads "09:05Z (to the
 * minute)", not ":00Z", so it says the seconds are unknown.
 */
export function Time({
  iso,
  mode = "slot",
  empty = "—",
  className,
  precision = "second",
}: {
  iso: string | null | undefined
  mode?: "slot" | "ago" | "day" | "stamp"
  empty?: string
  className?: string
  precision?: "second" | "minute"
}) {
  const now = useNow()
  if (!iso)
    return (
      <span className={cn("text-muted-foreground", className)}>{empty}</span>
    )
  const text =
    mode === "ago"
      ? ago(iso, now)
      : mode === "day"
        ? day(iso, now)
        : mode === "stamp"
          ? fullStamp(iso, precision)
          : slot(iso, now)
  return (
    <time
      dateTime={iso}
      title={
        precision === "minute"
          ? `${fullStamp(iso, precision)} (to the minute)`
          : fullStamp(iso, precision)
      }
      className={cn("whitespace-nowrap tabular-nums", className)}
    >
      {text}
    </time>
  )
}

/** "4m ago" against the panel's `now`. Shorthand for `<Time mode="ago">`. */
export function RelativeTime(props: {
  iso: string | null | undefined
  empty?: string
  className?: string
}) {
  return <Time {...props} mode="ago" empty={props.empty ?? "never"} />
}
