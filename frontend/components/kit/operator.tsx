import { UserRoundIcon } from "lucide-react"

/**
 * The sidebar footer for panels that know who is using them (lib/operator.ts).
 * Display only: there is nothing to sign out of on an mTLS site. Render
 * nothing when the name is unknown, rather than a placeholder.
 */
export function OperatorBadge({
  name,
  detail,
}: {
  name: string | null
  /** Second line: what this panel instance points at ("RU + EU panels"). */
  detail?: string
}) {
  if (!name) return null
  return (
    <div className="flex min-w-0 items-center gap-2 overflow-hidden rounded-md p-2 transition-[padding] duration-200 ease-linear group-data-[collapsible=icon]:overflow-visible group-data-[collapsible=icon]:p-0">
      <span
        className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted"
        title={name}
      >
        <UserRoundIcon className="size-4.5" aria-hidden />
      </span>
      <span className="grid min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
        <span className="truncate text-sm font-medium">{name}</span>
        {detail ? (
          <span className="truncate text-xs text-muted-foreground">
            {detail}
          </span>
        ) : null}
      </span>
    </div>
  )
}
