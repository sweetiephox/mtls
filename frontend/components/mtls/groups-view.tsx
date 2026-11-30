"use client"

import { UsersRoundIcon } from "lucide-react"

import { Freshness } from "@/components/kit/freshness"
import { LinkButton } from "@/components/kit/link-button"
import { OverflowList } from "@/components/kit/overflow-list"
import { PageHeader } from "@/components/kit/page-header"
import { EmptyState, ErrorState } from "@/components/kit/states"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { usePoll } from "@/hooks/use-poll"
import { EntityLink } from "@/lib/entities"
import { num, plural } from "@/lib/format"
import { api } from "@/lib/mtls-api"

/**
 * Groups exist only through their members, so this list is derived: to make
 * or remove a group, change its members' groups on their pages.
 */
export function GroupsView() {
  const groups = usePoll((signal) => api.groups(signal), { every: 30_000 })
  const data = groups.data ?? []

  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      <PageHeader
        title="Groups"
        description="A group exists while it has members. Add or remove one on a user’s page."
        status={
          <Freshness
            updatedAt={groups.updatedAt}
            loading={groups.loading}
            error={groups.error}
            onRefresh={groups.reload}
          />
        }
      />
      {groups.error ? (
        <ErrorState
          title="Couldn’t load groups"
          message={groups.error}
          onRetry={groups.reload}
        />
      ) : null}
      {!groups.initial && !groups.error && data.length === 0 ? (
        <EmptyState
          icon={UsersRoundIcon}
          title="No groups yet"
          description="Give a user a group and it shows up here."
          action={<LinkButton href="/users">Users</LinkButton>}
        />
      ) : (
        <div className="overflow-x-auto surface">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50">
                <TableHead>Group</TableHead>
                <TableHead className="hidden text-right sm:table-cell">
                  Members
                </TableHead>
                <TableHead className="w-full">Who</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody aria-busy={groups.loading || undefined}>
              {groups.initial && !groups.error
                ? Array.from({ length: 3 }, (_, i) => (
                    <TableRow key={i}>
                      <TableCell>
                        <Skeleton className="h-5 w-20" />
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        <Skeleton className="ml-auto h-5 w-6" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-5 w-48" />
                      </TableCell>
                    </TableRow>
                  ))
                : data.map((group) => (
                    <TableRow key={group.name} id={`group-${group.name}`}>
                      <TableCell className="min-w-28 font-mono font-medium wrap-anywhere whitespace-normal">
                        {group.name}
                        <span className="block font-sans text-xs font-normal text-muted-foreground sm:hidden">
                          {plural(group.members.length, "member")}
                        </span>
                      </TableCell>
                      <TableCell className="hidden text-right tabular-nums sm:table-cell">
                        {num(group.members.length)}
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <div className="max-w-32 sm:max-w-none">
                          <OverflowList
                            lines={1}
                            noun="members"
                            texts={group.members}
                          >
                            {group.members.map((member) => (
                              <EntityLink
                                key={member}
                                to={{ kind: "user", name: member }}
                              >
                                {member}
                              </EntityLink>
                            ))}
                          </OverflowList>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
            </TableBody>
          </Table>
        </div>
      )}
      {!groups.initial && data.length ? (
        <p className="text-xs text-muted-foreground">
          {plural(data.length, "group")}
        </p>
      ) : null}
    </div>
  )
}
