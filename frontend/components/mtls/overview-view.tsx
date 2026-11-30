"use client"

import { DownloadIcon, FileClockIcon } from "lucide-react"

import { CopyButton } from "@/components/kit/copy-button"
import { Facts } from "@/components/kit/facts"
import { Freshness } from "@/components/kit/freshness"
import { LinkButton } from "@/components/kit/link-button"
import { PageHeader, Section } from "@/components/kit/page-header"
import { Stat, StatGrid } from "@/components/kit/stat"
import { ErrorState } from "@/components/kit/states"
import { useNow } from "@/components/kit/panel-context"
import { StatusBadge } from "@/components/kit/status-badge"
import { Time } from "@/components/kit/time"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { AuditTable } from "@/components/mtls/audit-table"
import {
  FeedWarning,
  REVOCATION_TIMING,
  feedHealth,
  useOverview,
} from "@/components/mtls/feed-status"
import { usePoll } from "@/hooks/use-poll"
import { saveFile, shortHex } from "@/lib/download"
import { num } from "@/lib/format"
import { api } from "@/lib/mtls-api"
import { FEED_STATUS } from "@/lib/statuses"

const POLL = { every: 30_000 }

/** Counts (served as counts: no lists), Caddy's feed, the CA and the latest audit entries. */
export function OverviewView() {
  const counts = useOverview()
  const ca = usePoll((signal) => api.ca(signal), POLL)
  const audit = usePoll((signal) => api.audit({ limit: 8 }, signal), POLL)
  const now = useNow()
  const lastPoll = counts.data?.feed_last_poll_at
  const health = feedHealth(lastPoll, now)

  const reload = () => {
    counts.reload()
    ca.reload()
    audit.reload()
  }
  const error = counts.error ?? ca.error ?? audit.error
  const value = (n: number | undefined) =>
    n === undefined ? <Skeleton className="h-8 w-12" /> : num(n)

  return (
    <div className="grid gap-8">
      <PageHeader
        title="Overview"
        description="Who can get in, and what changed lately."
        status={
          <Freshness
            updatedAt={counts.updatedAt}
            loading={counts.loading || ca.loading || audit.loading}
            error={error}
            onRefresh={reload}
          />
        }
      />
      {error ? (
        <ErrorState
          title="Couldn’t load the overview"
          message={error}
          onRetry={reload}
        />
      ) : null}

      <StatGrid>
        <Stat
          label="Users"
          value={value(counts.data?.users)}
          href="/users"
          hrefLabel="Open users"
        />
        <Stat
          label="Live certificates"
          value={value(counts.data?.live_certs)}
          href="/certs?status=live"
          hrefLabel="Open live certificates"
        />
        <Stat
          label="Groups"
          value={value(counts.data?.groups)}
          href="/groups"
          hrefLabel="Open groups"
        />
      </StatGrid>

      <Section
        id="feed"
        title="Caddy access list"
        description={REVOCATION_TIMING}
      >
        <FeedWarning overview={counts} />
        <Facts
          items={[
            {
              label: "Caddy last polled",
              value:
                lastPoll === undefined ? (
                  <Skeleton className="h-5 w-24" />
                ) : lastPoll === null ? (
                  "never, since mtls started"
                ) : (
                  <Time iso={lastPoll} mode="ago" />
                ),
            },
            {
              label: "Feed",
              value:
                health === "unknown" ? (
                  counts.error ? (
                    "—"
                  ) : (
                    <Skeleton className="h-5 w-16" />
                  )
                ) : (
                  <StatusBadge look={FEED_STATUS[health]} />
                ),
              hint:
                health === "healthy"
                  ? "Revocations reach Caddy within seconds."
                  : health === "unknown"
                    ? undefined
                    : "Caddy keeps its last access list until it polls again.",
            },
          ]}
        />
      </Section>

      <Section
        id="ca"
        title="Certificate authority"
        description="Sites trust client certificates signed by this CA. Devices don’t need it; servers that check certificates themselves do."
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={!ca.data}
            onClick={() =>
              ca.data &&
              saveFile("ca.crt", ca.data.pem, "application/x-pem-file")
            }
          >
            <DownloadIcon data-icon="inline-start" aria-hidden />
            Download ca.crt
          </Button>
        }
      >
        <Facts
          items={[
            {
              label: "Subject",
              value: ca.data ? (
                ca.data.subject
              ) : (
                <Skeleton className="h-5 w-32" />
              ),
            },
            {
              label: "Valid from",
              value: ca.data ? (
                <Time iso={ca.data.not_before} mode="day" />
              ) : (
                <Skeleton className="h-5 w-20" />
              ),
            },
            {
              label: "Expires",
              value: ca.data ? (
                <Time iso={ca.data.not_after} mode="day" />
              ) : (
                <Skeleton className="h-5 w-20" />
              ),
            },
            {
              label: "Fingerprint (SHA-256)",
              value: ca.data ? (
                <>
                  <span
                    className="min-w-0 truncate font-mono text-xs"
                    title={ca.data.fingerprint}
                  >
                    {shortHex(ca.data.fingerprint, 24)}
                  </span>
                  <CopyButton
                    value={ca.data.fingerprint}
                    label="Copy CA fingerprint"
                    size="icon-xs"
                  />
                </>
              ) : (
                <Skeleton className="h-5 w-40" />
              ),
            },
          ]}
        />
      </Section>

      <Section
        id="recent"
        title="Recent changes"
        actions={
          <LinkButton href="/audit" size="sm">
            <FileClockIcon data-icon="inline-start" aria-hidden />
            Audit log
          </LinkButton>
        }
      >
        <AuditTable
          entries={audit.data ?? []}
          loading={audit.initial && !audit.error}
          pageSize={8}
          empty="Nothing has happened yet."
        />
      </Section>
    </div>
  )
}
