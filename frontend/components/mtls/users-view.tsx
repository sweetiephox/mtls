"use client"

import { useMemo } from "react"
import { PlusIcon, UsersIcon } from "lucide-react"

import { DataTable, type Columns } from "@/components/kit/data-table"
import { FilterBar, FilterField } from "@/components/kit/filter-bar"
import { Freshness } from "@/components/kit/freshness"
import { LinkButton } from "@/components/kit/link-button"
import { OverflowList } from "@/components/kit/overflow-list"
import { PageHeader } from "@/components/kit/page-header"
import { SearchInput } from "@/components/kit/search-input"
import { EmptyState, ErrorState, NoMatches } from "@/components/kit/states"
import { Tag } from "@/components/kit/tag"
import { Time } from "@/components/kit/time"
import { useSearchState } from "@/hooks/use-search-state"
import { usePoll } from "@/hooks/use-poll"
import { userHref } from "@/lib/entities"
import { num, plural } from "@/lib/format"
import { api, type User } from "@/lib/mtls-api"

/** Every user, searchable by name or group; rows open the user. */
export function UsersView() {
  const users = usePoll((signal) => api.users(signal), { every: 30_000 })
  const [params, setParams] = useSearchState({ q: "" })

  const columns = useMemo<Columns<User>>(
    () => [
      {
        accessorKey: "name",
        header: "Name",
        meta: { hideable: false, className: "min-w-32 whitespace-normal" },
        cell: ({ row }) => (
          <span className="font-mono font-medium wrap-anywhere">
            {row.original.name}
          </span>
        ),
      },
      {
        id: "groups",
        accessorFn: (user) => user.groups.join(" "),
        header: "Groups",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.groups.length ? (
            // Phones: a long group squeezes into "+N" (its popover lists
            // them in full) instead of widening the table.
            <div className="max-w-36 sm:max-w-md">
              <OverflowList lines={1} noun="groups" texts={row.original.groups}>
                {row.original.groups.map((group) => (
                  <Tag key={group} mono className="max-w-full">
                    <span className="truncate">{group}</span>
                  </Tag>
                ))}
              </OverflowList>
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        accessorKey: "live_certs",
        header: "Live certs",
        enableGlobalFilter: false,
        meta: { align: "end" },
        cell: ({ row }) => (
          <span className="tabular-nums">{num(row.original.live_certs)}</span>
        ),
      },
      {
        accessorKey: "created_at",
        header: "Created",
        sortingFn: "datetime",
        enableGlobalFilter: false,
        meta: { className: "hidden sm:table-cell" },
        cell: ({ row }) => <Time iso={row.original.created_at} mode="day" />,
      },
    ],
    []
  )

  const data = users.data ?? []
  const shown = params.q
    ? data.filter((u) =>
        [u.name, ...u.groups].some((s) =>
          s.toLowerCase().includes(params.q.toLowerCase())
        )
      ).length
    : data.length

  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      <PageHeader
        title="Users"
        description="People and machines that can hold certificates. Groups decide which sites let them in."
        status={
          <Freshness
            updatedAt={users.updatedAt}
            loading={users.loading}
            error={users.error}
            onRefresh={users.reload}
          />
        }
        actions={
          <LinkButton href="/users/new" variant="default" size="sm">
            <PlusIcon data-icon="inline-start" aria-hidden />
            New user
          </LinkButton>
        }
      />
      {users.error ? (
        <ErrorState
          title="Couldn’t load users"
          message={users.error}
          onRetry={users.reload}
        />
      ) : null}
      {!users.initial && !users.error && data.length === 0 ? (
        <EmptyState
          icon={UsersIcon}
          title="No users yet"
          description="Add a user, then issue them a certificate."
          action={
            <LinkButton href="/users/new" size="sm">
              New user
            </LinkButton>
          }
        />
      ) : (
        <div className="grid gap-3">
          <FilterBar
            active={params.q ? 1 : 0}
            onClear={() => setParams({ q: "" })}
          >
            <FilterField id="users-q" label="Search">
              <SearchInput
                id="users-q"
                value={params.q}
                onChange={(q) => setParams({ q })}
                placeholder="Part of a name or group"
              />
            </FilterField>
          </FilterBar>
          <DataTable
            columns={columns}
            data={data}
            loading={users.initial && !users.error}
            globalFilter={params.q}
            getRowId={(user) => user.name}
            rowHref={(user) => userHref(user.name)}
            rowLabel={(user) => `Open ${user.name}`}
            initialSorting={[{ id: "name", desc: false }]}
            pageSize={25}
            empty={<NoMatches what="users" />}
          />
          {!users.initial && !users.error ? (
            <p className="text-xs text-muted-foreground">
              {params.q
                ? `${num(shown)} of ${plural(data.length, "user")}`
                : plural(data.length, "user")}
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}
