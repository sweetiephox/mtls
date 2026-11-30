"use client"

import { FilterBar, FilterField } from "@/components/kit/filter-bar"
import { Freshness } from "@/components/kit/freshness"
import { PageHeader } from "@/components/kit/page-header"
import { SearchInput } from "@/components/kit/search-input"
import { ErrorState, NoMatches } from "@/components/kit/states"
import { AuditTable } from "@/components/mtls/audit-table"
import { usePoll } from "@/hooks/use-poll"
import { useSearchState } from "@/hooks/use-search-state"
import { plural } from "@/lib/format"
import { api } from "@/lib/mtls-api"

const LIMIT = 1000

/** Every change, from the panel and the command line, newest first. */
export function AuditView() {
  const audit = usePoll((signal) => api.audit(LIMIT, signal), { every: 30_000 })
  const [params, setParams] = useSearchState({ q: "" })
  const data = audit.data ?? []

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Audit log"
        description="Every change, from this panel and the command line (cli:<user>)."
        status={
          <Freshness
            updatedAt={audit.updatedAt}
            loading={audit.loading}
            error={audit.error}
            onRefresh={audit.reload}
          />
        }
      />
      {audit.error ? (
        <ErrorState
          title="Couldn’t load the audit log"
          message={audit.error}
          onRetry={audit.reload}
        />
      ) : null}
      <div className="grid gap-3">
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
          loading={audit.initial && !audit.error}
          globalFilter={params.q}
          empty={
            params.q ? (
              <NoMatches what="entries" />
            ) : (
              "Nothing has happened yet."
            )
          }
        />
        {!audit.initial && !audit.error ? (
          <p className="text-xs text-muted-foreground">
            {data.length >= LIMIT
              ? `The latest ${plural(LIMIT, "entry", "entries")}`
              : plural(data.length, "entry", "entries")}
          </p>
        ) : null}
      </div>
    </div>
  )
}
