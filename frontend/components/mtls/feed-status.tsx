"use client"

import { TriangleAlertIcon } from "lucide-react"

import { useNow } from "@/components/kit/panel-context"
import { Time } from "@/components/kit/time"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { usePoll, type PollState } from "@/hooks/use-poll"
import { api, type Overview } from "@/lib/mtls-api"

/**
 * Caddy long-polls the access-list feed (a poll answers within 25 s), so a
 * healthy follower is never much more than half a minute old. Past this, a
 * revocation may not have reached Caddy.
 */
export const FEED_STALE_MS = 2 * 60_000

export type FeedHealth = "healthy" | "stale" | "never" | "unknown"

/** How Caddy's feed looks from its last poll time, against `now` (ms or ISO). */
export function feedHealth(
  lastPoll: string | null | undefined,
  now: number | string | null
): FeedHealth {
  if (lastPoll === undefined || now === null) return "unknown"
  if (lastPoll === null) return "never"
  const at = Date.parse(lastPoll)
  const nowMs = typeof now === "number" ? now : Date.parse(now)
  if (!Number.isFinite(at) || !Number.isFinite(nowMs)) return "unknown"
  return nowMs - at > FEED_STALE_MS ? "stale" : "healthy"
}

/** The qualifier every "revoked within seconds" line carries. */
export const REVOCATION_TIMING =
  "Revoking reaches every site behind Caddy within seconds while Caddy’s access-list feed is healthy."

/** `GET /api/overview`, polled: the counts and the feed's last poll. */
export function useOverview(): PollState<Overview> {
  return usePoll((signal) => api.overview(signal), { every: 30_000 })
}

/**
 * A warning while Caddy hasn't polled the feed lately (or ever): revocations
 * and group changes may not have reached it. Nothing while healthy, or while
 * the overview can't be read (the page's own errors say so).
 */
export function FeedWarning({ overview }: { overview: PollState<Overview> }) {
  const now = useNow()
  const last = overview.data?.feed_last_poll_at
  const health = feedHealth(last, now)
  if (health !== "stale" && health !== "never") return null
  return (
    <Alert variant="destructive" role="status">
      <TriangleAlertIcon aria-hidden />
      <AlertTitle>Caddy isn’t following the access list</AlertTitle>
      <AlertDescription>
        {health === "never" ? (
          <>Caddy hasn’t polled the access-list feed since mtls started.</>
        ) : (
          <>
            Caddy last polled the access-list feed{" "}
            <Time iso={last} mode="ago" />.
          </>
        )}{" "}
        Until it does, revocations and group changes don’t reach your sites:
        Caddy keeps the access list it had. Check Caddy’s logs and its{" "}
        <span className="font-mono">mtls</span> settings.
      </AlertDescription>
    </Alert>
  )
}
