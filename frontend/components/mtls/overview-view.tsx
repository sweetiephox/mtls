"use client"

import { DownloadIcon, FileClockIcon } from "lucide-react"

import { CopyButton } from "@/components/kit/copy-button"
import { Facts } from "@/components/kit/facts"
import { Freshness } from "@/components/kit/freshness"
import { LinkButton } from "@/components/kit/link-button"
import { PageHeader, Section } from "@/components/kit/page-header"
import { Stat, StatGrid } from "@/components/kit/stat"
import { ErrorState } from "@/components/kit/states"
import { Time } from "@/components/kit/time"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { AuditTable } from "@/components/mtls/audit-table"
import { usePoll } from "@/hooks/use-poll"
import { saveFile, shortHex } from "@/lib/download"
import { num } from "@/lib/format"
import { api } from "@/lib/mtls-api"

const POLL = { every: 30_000 }

type Counts = { users: number; live: number; groups: number }

/** Counts, the CA and the latest audit entries. */
export function OverviewView() {
  const counts = usePoll<Counts>(async (signal) => {
    const [users, certs, groups] = await Promise.all([
      api.users(signal),
      api.certs(undefined, signal),
      api.groups(signal),
    ])
    return {
      users: users.length,
      live: certs.filter((c) => c.status === "live").length,
      groups: groups.length,
    }
  }, POLL)
  const ca = usePoll((signal) => api.ca(signal), POLL)
  const audit = usePoll((signal) => api.audit(8, signal), POLL)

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
          value={value(counts.data?.live)}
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
