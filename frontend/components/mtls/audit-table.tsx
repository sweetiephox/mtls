"use client"

import { useMemo } from "react"

import { DataTable, type Columns } from "@/components/kit/data-table"
import { Tag } from "@/components/kit/tag"
import { Time } from "@/components/kit/time"
import type { AuditEntry } from "@/lib/mtls-api"

/** The audit log as a table, newest first; `globalFilter` searches it. */
export function AuditTable({
  entries,
  loading,
  empty,
  globalFilter,
  pageSize = 25,
}: {
  entries: AuditEntry[]
  loading?: boolean
  empty: React.ReactNode
  globalFilter?: string
  pageSize?: number
}) {
  const columns = useMemo<Columns<AuditEntry>>(
    () => [
      {
        accessorKey: "at",
        header: "When",
        sortingFn: "datetime",
        enableGlobalFilter: false,
        cell: ({ row }) => <Time iso={row.original.at} />,
      },
      {
        accessorKey: "actor",
        header: "Actor",
        // Phones: actor and action go under the target (Target cell).
        meta: { className: "hidden min-w-24 whitespace-normal sm:table-cell" },
        cell: ({ row }) => (
          <span className="font-mono wrap-anywhere">{row.original.actor}</span>
        ),
      },
      {
        accessorKey: "action",
        header: "Action",
        meta: { className: "hidden sm:table-cell" },
        cell: ({ row }) => <Tag mono>{row.original.action}</Tag>,
      },
      {
        accessorKey: "target",
        header: "Target",
        // Long names wrap; on phones the detail (its own column from md)
        // follows under the target, in full.
        meta: { className: "min-w-32 whitespace-normal" },
        cell: ({ row }) => (
          <span className="grid gap-0.5">
            <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground sm:hidden">
              <Tag mono>{row.original.action}</Tag>
              <span>
                by{" "}
                <span className="font-mono wrap-anywhere">
                  {row.original.actor}
                </span>
              </span>
            </span>
            <span className="font-mono wrap-anywhere">
              {row.original.target || "—"}
            </span>
            {row.original.detail ? (
              <span className="text-xs wrap-anywhere text-muted-foreground md:hidden">
                {row.original.detail}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        accessorKey: "detail",
        header: "Detail",
        meta: { className: "hidden whitespace-normal md:table-cell" },
        cell: ({ row }) => (
          <span className="block max-w-md wrap-anywhere text-muted-foreground">
            {row.original.detail || "—"}
          </span>
        ),
      },
    ],
    []
  )
  return (
    <DataTable
      columns={columns}
      data={entries}
      loading={loading}
      getRowId={(entry) => String(entry.id)}
      initialSorting={[{ id: "at", desc: true }]}
      globalFilter={globalFilter}
      pageSize={pageSize}
      empty={empty}
    />
  )
}
