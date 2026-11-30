"use client"

import { FilterBar, FilterField } from "@/components/kit/filter-bar"
import { Freshness } from "@/components/kit/freshness"
import { PageHeader } from "@/components/kit/page-header"
import { SelectField } from "@/components/kit/select-field"
import { ErrorState, NoMatches } from "@/components/kit/states"
import { CertTable } from "@/components/mtls/cert-table"
import { usePoll } from "@/hooks/use-poll"
import { useSearchState } from "@/hooks/use-search-state"
import { num, plural } from "@/lib/format"
import { api } from "@/lib/mtls-api"

const STATUS_OPTIONS = [
  { value: "all", label: "Any status" },
  { value: "live", label: "Live" },
  { value: "revoked", label: "Revoked" },
  { value: "expired", label: "Expired" },
]

const ANY_USER = "*"

/** Every certificate, filtered by status and user (both kept in the URL). */
export function CertsView() {
  const [params, setParams] = useSearchState({ status: "all", user: "" })
  const certs = usePoll(
    (signal) => api.certs(params.user || undefined, signal),
    {
      every: 30_000,
      key: params.user,
    }
  )
  const users = usePoll((signal) => api.users(signal))

  const all = certs.data ?? []
  const shown =
    params.status === "all"
      ? all
      : all.filter((c) => c.status === params.status)
  const active = (params.status !== "all" ? 1 : 0) + (params.user ? 1 : 0)
  const userOptions = [
    { value: ANY_USER, label: "Any user" },
    ...(users.data ?? []).map((u) => ({
      value: u.name,
      label: u.name,
      hint: `${num(u.live_certs)} live`,
    })),
  ]

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Certificates"
        description="Issue a certificate from its user’s page. Revoking takes effect on every site within seconds."
        status={
          <Freshness
            updatedAt={certs.updatedAt}
            loading={certs.loading}
            error={certs.error}
            onRefresh={certs.reload}
          />
        }
      />
      {certs.error ? (
        <ErrorState
          title="Couldn’t load certificates"
          message={certs.error}
          onRetry={certs.reload}
        />
      ) : null}
      <div className="grid gap-3">
        <FilterBar
          active={active}
          onClear={() => setParams({ status: "all", user: "" })}
        >
          <FilterField id="certs-status" label="Status">
            <SelectField
              id="certs-status"
              labelledBy="certs-status-label"
              value={params.status}
              onValueChange={(status) => setParams({ status })}
              options={STATUS_OPTIONS}
              className="w-full sm:w-40"
            />
          </FilterField>
          <FilterField id="certs-user" label="User">
            <SelectField
              id="certs-user"
              labelledBy="certs-user-label"
              mono
              value={params.user || ANY_USER}
              onValueChange={(user) =>
                setParams({ user: user === ANY_USER ? "" : user })
              }
              options={userOptions}
              className="w-full sm:w-56"
            />
          </FilterField>
        </FilterBar>
        <CertTable
          certs={shown}
          loading={certs.initial && !certs.error}
          showUser
          onChanged={certs.reload}
          empty={
            active ? (
              <NoMatches what="certificates" />
            ) : (
              "No certificates yet. Issue one from a user’s page."
            )
          }
        />
        {!certs.initial && !certs.error ? (
          <p className="text-xs text-muted-foreground">
            {active
              ? `${num(shown.length)} of ${plural(all.length, "certificate")}`
              : plural(all.length, "certificate")}
          </p>
        ) : null}
      </div>
    </div>
  )
}
