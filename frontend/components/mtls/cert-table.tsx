"use client"

import { useMemo, useState } from "react"
import { BanIcon } from "lucide-react"

import { CopyButton } from "@/components/kit/copy-button"
import { ConfirmDialog } from "@/components/kit/confirm-dialog"
import { DataTable, type Columns } from "@/components/kit/data-table"
import { StatusBadge, statusOf } from "@/components/kit/status-badge"
import { Time } from "@/components/kit/time"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import { shortHex } from "@/lib/download"
import { EntityLink } from "@/lib/entities"
import { api, type Cert } from "@/lib/mtls-api"
import { CERT_STATUS } from "@/lib/statuses"

/**
 * Certificates as a table: serial, (user), label, status, expiry, the
 * fingerprint (short, with Copy for the whole), and Revoke for live ones,
 * behind a confirm. `onChanged` runs after a revoke so the page reloads.
 */
export function CertTable({
  certs,
  loading,
  showUser = false,
  empty,
  onChanged,
}: {
  certs: Cert[]
  loading?: boolean
  showUser?: boolean
  empty: React.ReactNode
  onChanged: () => void
}) {
  const [revoking, setRevoking] = useState<Cert | null>(null)

  const columns = useMemo<Columns<Cert>>(
    () => [
      {
        accessorKey: "serial",
        header: "Serial",
        cell: ({ row }) => (
          <span className="font-mono text-xs" title={row.original.serial}>
            {shortHex(row.original.serial)}
          </span>
        ),
      },
      ...(showUser
        ? ([
            {
              accessorKey: "username",
              header: "User",
              cell: ({ row }) => (
                <EntityLink to={{ kind: "user", name: row.original.username }}>
                  {row.original.username}
                </EntityLink>
              ),
            },
          ] satisfies Columns<Cert>)
        : []),
      {
        accessorKey: "label",
        header: "Label",
        cell: ({ row }) =>
          row.original.label ? (
            <span className="font-mono">{row.original.label}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <StatusBadge
            size="compact"
            look={statusOf(CERT_STATUS, row.original.status)}
            title={
              row.original.revoked_at
                ? `Revoked by ${row.original.revoked_by ?? "unknown"}`
                : undefined
            }
          />
        ),
      },
      {
        accessorKey: "not_after",
        header: "Expires",
        sortingFn: "datetime",
        enableGlobalFilter: false,
        cell: ({ row }) => <Time iso={row.original.not_after} mode="day" />,
      },
      {
        accessorKey: "fingerprint",
        header: "Fingerprint",
        meta: { className: "hidden md:table-cell" },
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-1">
            <span
              className="font-mono text-xs"
              title={row.original.fingerprint}
            >
              {shortHex(row.original.fingerprint)}
            </span>
            <CopyButton
              value={row.original.fingerprint}
              label={`Copy fingerprint of ${row.original.serial}`}
              size="icon-xs"
            />
          </span>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "end" },
        cell: ({ row }) =>
          row.original.status === "live" ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => setRevoking(row.original)}
              aria-label={`Revoke certificate ${row.original.serial}`}
            >
              <BanIcon data-icon="inline-start" aria-hidden />
              Revoke
            </Button>
          ) : null,
      },
    ],
    [showUser]
  )

  const target = revoking
  return (
    <>
      <DataTable
        columns={columns}
        data={certs}
        loading={loading}
        getRowId={(cert) => cert.serial}
        initialSorting={[{ id: "not_after", desc: true }]}
        empty={empty}
      />
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null)
        }}
        title={`Revoke certificate ${target ? shortHex(target.serial) : ""}?`}
        description={
          target
            ? `${target.username}${target.label ? ` (${target.label})` : ""} loses access within seconds, on every site behind Caddy. A revoked certificate can’t be brought back; issue a new one instead.`
            : ""
        }
        action="Revoke certificate"
        onConfirm={async () => {
          if (!target) return
          await api.revoke(target.serial)
          toast.add({
            title: "Certificate revoked",
            description: `${target.username} · ${shortHex(target.serial)}`,
            type: "success",
          })
          onChanged()
        }}
      />
    </>
  )
}
