"use client"

import { useId, useMemo, useState } from "react"
import { BanIcon, ChevronDownIcon } from "lucide-react"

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
        // Phones: the fingerprint column is hidden; a toggle here opens the
        // full serial and fingerprint, each with Copy.
        cell: ({ row }) => <SerialCell cert={row.original} />,
      },
      ...(showUser
        ? ([
            {
              accessorKey: "username",
              header: "User",
              meta: { className: "max-w-44" },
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
        // Phones: under the serial instead (SerialCell).
        meta: { className: "hidden min-w-28 whitespace-normal sm:table-cell" },
        cell: ({ row }) =>
          row.original.label ? (
            <span className="font-mono wrap-anywhere">
              {row.original.label}
            </span>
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
        // Phones: in the serial's details.
        meta: { className: "hidden sm:table-cell" },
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
              <span className="max-sm:sr-only">Revoke</span>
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
            ? `${target.username}${target.label ? ` (${target.label})` : ""} loses access on every site behind Caddy, within seconds while Caddy’s access-list feed is healthy (the Overview shows when it last polled). A revoked certificate can’t be brought back; issue a new one instead.`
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

/**
 * The short serial; below md also a toggle that opens the full serial and
 * fingerprint (each copyable), which the hidden fingerprint column shows on
 * wider screens.
 */
function SerialCell({ cert }: { cert: Cert }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <span className="grid gap-1">
      <span className="inline-flex items-center gap-1">
        <span className="font-mono text-xs" title={cert.serial}>
          <span className="max-sm:hidden">{shortHex(cert.serial)}</span>
          <span className="sm:hidden">{shortHex(cert.serial, 8)}</span>
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          className="md:hidden"
          title="Details"
          aria-expanded={open}
          aria-controls={id}
          aria-label={`${open ? "Hide" : "Show"} details of certificate ${shortHex(cert.serial)}`}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronDownIcon
            aria-hidden
            className={
              open ? "rotate-180 transition-transform" : "transition-transform"
            }
          />
        </Button>
      </span>
      {cert.label ? (
        <span className="max-w-32 font-mono text-xs wrap-anywhere whitespace-normal text-muted-foreground sm:hidden">
          {cert.label}
        </span>
      ) : null}
      {open ? (
        <dl
          id={id}
          className="grid w-36 gap-1 text-xs whitespace-normal md:hidden"
        >
          <div className="grid gap-0.5 sm:hidden">
            <dt className="text-muted-foreground">Expires</dt>
            <dd>
              <Time iso={cert.not_after} mode="day" />
            </dd>
          </div>
          <FullValue label="Serial" value={cert.serial} />
          <FullValue label="Fingerprint (SHA-256)" value={cert.fingerprint} />
        </dl>
      ) : null}
    </span>
  )
}

function FullValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex items-start gap-1">
        <span className="min-w-0 font-mono wrap-anywhere select-all">
          {value}
        </span>
        <CopyButton
          value={value}
          label={`Copy ${label.toLowerCase()}`}
          size="icon-xs"
        />
      </dd>
    </div>
  )
}
