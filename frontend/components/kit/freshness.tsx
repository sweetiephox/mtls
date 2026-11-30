"use client"

import { useCallback, useSyncExternalStore } from "react"
import { RefreshCwIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useMinDuration } from "@/hooks/use-min-duration"

// A hidden tab doesn't tick; showing it again brings the label up to date.
function subscribeToSeconds(onChange: () => void) {
  const timer = setInterval(() => {
    if (document.visibilityState === "visible") onChange()
  }, 1000)
  document.addEventListener("visibilitychange", onChange)
  return () => {
    clearInterval(timer)
    document.removeEventListener("visibilitychange", onChange)
  }
}
const readServerSeconds = () => 0

/** "12s", "4m", "2h": an age for the line. */
function age(seconds: number) {
  return seconds < 60
    ? `${seconds}s`
    : seconds < 3600
      ? `${Math.floor(seconds / 60)}m`
      : `${Math.floor(seconds / 3600)}h`
}

/**
 * "updated 12s ago" plus a refresh button, for every polled screen. It ticks
 * on its own, so a frozen screen can’t pass for a live one. Pair it with
 * `usePoll`: `<Freshness {...poll} onRefresh={poll.reload} />`.
 *
 * When the last refresh failed (`error`), it says so in the danger tone and
 * keeps counting the age of what is on screen: "update failed · 2m old", or
 * "unavailable" when nothing has loaded yet. The page's ErrorState carries
 * the reason; this line only stops the old data passing for new.
 */
export function Freshness({
  updatedAt,
  loading,
  error,
  onRefresh,
  staleAfter = 60,
  className,
}: {
  updatedAt: number | null
  loading?: boolean
  /** The last refresh failed (usePoll's `error`); the data shown is older. */
  error?: string | null
  onRefresh: () => void
  /** Seconds after which the age turns warn. */
  staleAfter?: number
  className?: string
}) {
  // The refresh icon spins at least half a second (lib/min-duration.ts).
  const spinning = useMinDuration(!!loading)
  // The clock as the label needs it: every second for the first minute,
  // then once a minute (once an hour past one), plus the moment it turns
  // stale, so a quiet screen doesn't re-render every second.
  const readSeconds = useCallback(() => {
    const now = Math.floor(Date.now() / 1000)
    if (!updatedAt) return now
    const from = Math.round(updatedAt / 1000)
    const since = now - from
    if (since < 60) return now
    const step = since < 3600 ? 60 : 3600
    const shown = Math.floor(since / step) * step
    return from + (since > staleAfter && shown <= staleAfter ? since : shown)
  }, [updatedAt, staleAfter])
  const now = useSyncExternalStore(
    subscribeToSeconds,
    readSeconds,
    readServerSeconds
  )
  const seconds =
    updatedAt && now ? Math.max(0, now - Math.round(updatedAt / 1000)) : null
  const stale = seconds !== null && seconds > staleAfter
  const failed = !!error

  return (
    <div
      className={cn(
        "flex items-center gap-1 text-xs text-muted-foreground",
        className
      )}
    >
      <span
        className={cn(
          // Width reserved from sm (no jitter as the seconds tick); on phones
          // it may wrap under the title, where a right-aligned box looked indented.
          "whitespace-nowrap tabular-nums sm:min-w-[6.5rem] sm:text-right",
          stale && "text-warn-fg",
          failed && "text-danger-fg"
        )}
      >
        {failed
          ? updatedAt === null
            ? "unavailable"
            : seconds === null
              ? "update failed"
              : `update failed · ${age(seconds)} old`
          : seconds === null
            ? "loading…"
            : `updated ${age(seconds)} ago`}
      </span>
      {/* Announce arrivals and failures, not the per-second tick. The time
          waits for hydration (`now` is 0 in the server render, as is the
          visible age): a seed without a read time is stamped with the
          mount, which differs between the server and the browser. */}
      <span className="sr-only" aria-live="polite">
        {failed
          ? "Update failed; the data shown is older."
          : updatedAt && now
            ? `Data refreshed at ${new Date(updatedAt).toISOString().slice(11, 19)} UTC`
            : ""}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onRefresh}
        disabled={loading}
        // Disabled while refreshing, but it keeps keyboard focus (Base UI):
        // a refresh never drops the focused button's place to <body>.
        focusableWhenDisabled
        aria-label="Refresh now"
      >
        <RefreshCwIcon className={cn(spinning && "animate-spin")} aria-hidden />
      </Button>
    </div>
  )
}
