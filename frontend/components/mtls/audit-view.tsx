"use client"

import { useState } from "react"
import { HistoryIcon } from "lucide-react"

import { FilterBar, FilterField } from "@/components/kit/filter-bar"
import { Freshness } from "@/components/kit/freshness"
import { PageHeader } from "@/components/kit/page-header"
import { SearchInput } from "@/components/kit/search-input"
import { ErrorState, NoMatches } from "@/components/kit/states"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { AuditTable } from "@/components/mtls/audit-table"
import { usePoll } from "@/hooks/use-poll"
import { useSearchState } from "@/hooks/use-search-state"
import { num, plural } from "@/lib/format"
import { api, messageOf, type AuditEntry } from "@/lib/mtls-api"

/** Entries per request: the newest page is polled, older ones load on demand. */
export const AUDIT_PAGE = 200

/** Two runs of entries as one, newest first, each id once. */
export function mergeEntries(
  a: readonly AuditEntry[],
  b: readonly AuditEntry[]
): AuditEntry[] {
  const byId = new Map<number, AuditEntry>()
  for (const entry of [...b, ...a]) byId.set(entry.id, entry)
  return [...byId.values()].sort((x, y) => y.id - x.id)
}

/** Every change, from the panel and the command line, newest first. */
export function AuditView() {
  const head = usePoll((signal) => api.audit({ limit: AUDIT_PAGE }, signal), {
    every: 30_000,
  })
  // Everything loaded below the polled page, including the entries the head
  // held when "Load older" was pressed (a later poll can move the head past
  // them; they must not fall into a gap).
  const [older, setOlder] = useState<AuditEntry[]>([])
  const [end, setEnd] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [olderError, setOlderError] = useState<string | null>(null)
  const [params, setParams] = useSearchState({ q: "" })

  const data = mergeEntries(head.data ?? [], older)
  const headEnd = head.data !== undefined && head.data.length < AUDIT_PAGE
  const reachedEnd = end || (older.length === 0 && headEnd)

  async function loadOlder() {
    const oldest = data.at(-1)
    if (!oldest) return
    setLoadingOlder(true)
    setOlderError(null)
    try {
      const page = await api.audit({ limit: AUDIT_PAGE, before: oldest.id })
      setOlder((current) => mergeEntries(mergeEntries(current, data), page))
      if (page.length < AUDIT_PAGE) setEnd(true)
    } catch (error) {
      setOlderError(messageOf(error))
    } finally {
      setLoadingOlder(false)
    }
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      <PageHeader
        title="Audit log"
        description="Every change, from this panel and the command line (cli:<user>)."
        status={
          <Freshness
            updatedAt={head.updatedAt}
            loading={head.loading}
            error={head.error}
            onRefresh={head.reload}
          />
        }
      />
      {head.error ? (
        <ErrorState
          title="Couldn’t load the audit log"
          message={head.error}
          onRetry={head.reload}
        />
      ) : null}
      <div className="grid min-w-0 grid-cols-1 gap-3">
        <FilterBar
          active={params.q ? 1 : 0}
          onClear={() => setParams({ q: "" })}
        >
          <FilterField id="audit-q" label="Search">
            <SearchInput
              id="audit-q"
              value={params.q}
              onChange={(q) => setParams({ q })}
              placeholder="Part of an actor, action, target or detail"
            />
          </FilterField>
        </FilterBar>
        <AuditTable
          entries={data}
          loading={head.initial && !head.error}
          globalFilter={params.q}
          empty={
            params.q ? (
              reachedEnd ? (
                <NoMatches what="entries" />
              ) : (
                `No match in the ${plural(data.length, "entry", "entries")} loaded. Load older entries to search further back.`
              )
            ) : (
              "Nothing has happened yet."
            )
          }
        />
        {!head.initial && !head.error ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {reachedEnd
                ? `${plural(data.length, "entry", "entries")}, back to the first.`
                : `The latest ${num(data.length)} entries${params.q ? " are searched" : ""}; older ones aren’t loaded yet.`}
            </p>
            {reachedEnd ? null : (
              <Button
                variant="outline"
                size="sm"
                disabled={loadingOlder}
                onClick={loadOlder}
              >
                {loadingOlder ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <HistoryIcon data-icon="inline-start" aria-hidden />
                )}
                Load older
              </Button>
            )}
          </div>
        ) : null}
        {olderError ? (
          <p role="alert" className="text-sm text-destructive">
            Couldn’t load older entries: {olderError}
          </p>
        ) : null}
      </div>
    </div>
  )
}
