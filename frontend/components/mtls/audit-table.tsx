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
        cell: ({ row }) => (
          <span className="font-mono">{row.original.actor}</span>
        ),
      },
      {
        accessorKey: "action",
        header: "Action",
        cell: ({ row }) => <Tag mono>{row.original.action}</Tag>,
      },
      {
        accessorKey: "target",
        header: "Target",
        cell: ({ row }) => (
          <span className="font-mono">{row.original.target}</span>
        ),
      },
      {
        accessorKey: "detail",
        header: "Detail",
        meta: { className: "hidden md:table-cell" },
        cell: ({ row }) => (
          <span
            className="block max-w-md truncate text-muted-foreground"
            title={row.original.detail}
          >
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
