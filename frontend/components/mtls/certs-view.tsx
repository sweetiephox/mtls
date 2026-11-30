"use client"

import { useEffect } from "react"

import { FilterBar, FilterField } from "@/components/kit/filter-bar"
import { Freshness } from "@/components/kit/freshness"
import { PageHeader } from "@/components/kit/page-header"
import { SelectField } from "@/components/kit/select-field"
import { ErrorState, NoMatches } from "@/components/kit/states"
import { Button } from "@/components/ui/button"
import { CertTable } from "@/components/mtls/cert-table"
import {
  FeedWarning,
  REVOCATION_TIMING,
  useOverview,
} from "@/components/mtls/feed-status"
import { usePoll } from "@/hooks/use-poll"
import { useSearchState } from "@/hooks/use-search-state"
import { num, plural } from "@/lib/format"
import { api, type User } from "@/lib/mtls-api"

const STATUS_OPTIONS = [
  { value: "all", label: "Any status" },
  { value: "live", label: "Live" },
  { value: "revoked", label: "Revoked" },
  { value: "expired", label: "Expired" },
]
const STATUSES = new Set(STATUS_OPTIONS.map((o) => o.value))

const ANY_USER = "*"

/**
 * The user filter as the address has it, against the user list: `name` is
 * the user's own spelling (the server matches case-insensitively, the
 * select doesn't), `known` false when the list has no such user. While the
 * list isn't there, the address is taken as it is.
 */
export function canonicalUser(
  param: string,
  users: readonly Pick<User, "name">[] | undefined
): { name: string; known: boolean | null } {
  if (!param) return { name: "", known: true }
  if (!users) return { name: param, known: null }
  const match = users.find((u) => u.name.toLowerCase() === param.toLowerCase())
  return match
    ? { name: match.name, known: true }
    : { name: param, known: false }
}

/** The footer line: what is shown, out of what, and within which scope. */
export function countLabel({
  shown,
  total,
  status,
  user,
}: {
  shown: number
  total: number
  status: string
  user: string
}): string {
  const scope = user ? ` of ${user}` : ""
  if (status === "all") return `${plural(total, "certificate")}${scope}`
  return `${num(shown)} ${status} of ${plural(total, "certificate")}${scope}`
}

/** Every certificate, filtered by status and user (both kept in the URL). */
export function CertsView() {
  const [params, setParams] = useSearchState({ status: "all", user: "" })
  const users = usePoll((signal) => api.users(signal), { every: 60_000 })
  const user = canonicalUser(params.user, users.data)
  const status = STATUSES.has(params.status) ? params.status : "all"

  // A deep link in another case (?user=ALICE) or an unknown status: put the
  // address right, so the select shows the user it filters by.
  const fixUser = user.known && user.name !== params.user ? user.name : null
  const fixStatus = status !== params.status
  useEffect(() => {
    if (fixUser !== null) setParams({ user: fixUser })
    if (fixStatus) setParams({ status: "all" })
  }, [fixUser, fixStatus, setParams])

  const certs = usePoll(
    (signal) => api.certs(user.name || undefined, signal),
    // Keyed case-insensitively: canonicalising the case is no new resource.
    { every: 30_000, key: user.name.toLowerCase() }
  )
  const overview = useOverview()

  const all = certs.data ?? []
  const shown = status === "all" ? all : all.filter((c) => c.status === status)
  const active = (status !== "all" ? 1 : 0) + (user.name ? 1 : 0)
  const userOptions = [
    { value: ANY_USER, label: "Any user" },
    // Not a user (deleted, or a typo): still the visible selection.
    ...(user.known === false || (user.name && !users.data)
      ? [
          {
            value: user.name,
            label: user.name,
            hint: user.known === false ? "no such user" : undefined,
          },
        ]
      : []),
    ...(users.data ?? []).map((u) => ({
      value: u.name,
      label: u.name,
      hint: `${num(u.live_certs)} live`,
    })),
  ]

  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      <PageHeader
        title="Certificates"
        description={`Issue a certificate from its user’s page. ${REVOCATION_TIMING}`}
        status={
          <Freshness
            updatedAt={certs.updatedAt}
            loading={certs.loading}
            error={certs.error}
            onRefresh={certs.reload}
          />
        }
      />
      <FeedWarning overview={overview} />
      {certs.error ? (
        <ErrorState
          title="Couldn’t load certificates"
          message={certs.error}
          onRetry={certs.reload}
        />
      ) : null}
      <div className="grid min-w-0 grid-cols-1 gap-3">
        <FilterBar
          active={active}
          onClear={() => setParams({ status: "all", user: "" })}
        >
          <FilterField id="certs-status" label="Status">
            <SelectField
              id="certs-status"
              labelledBy="certs-status-label"
              value={status}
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
              value={user.name || ANY_USER}
              onValueChange={(user) =>
                setParams({ user: user === ANY_USER ? "" : user })
              }
              options={userOptions}
              className="w-full sm:w-56"
            />
          </FilterField>
        </FilterBar>
        {users.error && !users.data ? (
          <p
            role="alert"
            className="flex flex-wrap items-center gap-2 text-sm text-destructive"
          >
            Couldn’t load the users for the filter: {users.error}
            <Button size="xs" variant="outline" onClick={users.reload}>
              Retry
            </Button>
          </p>
        ) : null}
        <CertTable
          certs={shown}
          loading={certs.initial && !certs.error}
          showUser
          onChanged={certs.reload}
          empty={
            user.known === false ? (
              <span className="wrap-anywhere">
                There is no user named {user.name}.
              </span>
            ) : active ? (
              <NoMatches what="certificates" />
            ) : (
              "No certificates yet. Issue one from a user’s page."
            )
          }
        />
        {!certs.initial && !certs.error ? (
          <p className="text-xs wrap-anywhere text-muted-foreground">
            {countLabel({
              shown: shown.length,
              total: all.length,
              status,
              user: user.name,
            })}
          </p>
        ) : null}
      </div>
    </div>
  )
}
