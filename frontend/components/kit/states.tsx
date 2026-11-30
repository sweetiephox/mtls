import { CircleAlertIcon, RefreshCwIcon, type LucideIcon } from "lucide-react"

import { CopyButton } from "@/components/kit/copy-button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { describeError } from "@/lib/api"
import { cn } from "@/lib/utils"

/*
 * The states, one component per role (DESIGN.md › States):
 *
 *   first load of a page      PageSkeleton (or DataTable/ListTable `loading`)
 *   a pane loading later      LoadingState
 *   nothing exists yet        EmptyState (with the next action)
 *   filters exclude all rows  NoMatches (one line in the table's empty row)
 *   a request failed          ErrorState (`onRetry` adds the Retry button)
 *   raw backend output        ErrorBlock
 */

/** Nothing here yet: say what would be here and offer the next action. */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  titleAs: Title = "h2",
  className,
}: {
  icon: LucideIcon
  title: string
  /** Heading level. "h1" when the empty state is the whole page (404s). */
  titleAs?: "h1" | "h2" | "h3"
  description: React.ReactNode
  action?: React.ReactNode
  className?: string
}) {
  return (
    <Empty className={cn("border border-dashed", className)}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon aria-hidden />
        </EmptyMedia>
        <EmptyTitle>
          <Title className="text-sm font-medium">{title}</Title>
        </EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  )
}

/**
 * A request failed: what failed, one line the operator can act on, and a
 * retry. Keeps whatever data was already on screen; render it above or
 * below, not instead.
 *
 *   {poll.error ? <ErrorState title="Couldn’t load jobs" message={poll.error} onRetry={poll.reload} /> : null}
 *
 * Pass `error` instead of `message` for a thrown value (an error boundary, a
 * caught ApiError): describeError (lib/api.ts) turns it into operator copy,
 * never a framework's own text. `reference` is shown small and copyable (an
 * error boundary's `digest`, to find the server log).
 */
export function ErrorState({
  title,
  message,
  error,
  reference,
  onRetry,
  retrying = false,
  action,
  className,
}: {
  title: string
  /** The line to show. Wins over `error`. */
  message?: string
  /** A thrown value, described with describeError when `message` is unset. */
  error?: unknown
  /** An id to quote when reporting it ("digest 3244499291"). */
  reference?: string | null
  /** Adds an outline "Retry" button. */
  onRetry?: () => void
  /** A retry is in flight: the button spins and waits (it keeps focus). */
  retrying?: boolean
  /** Any other control in the Retry slot (a reset, a link); wins over `onRetry`. */
  action?: React.ReactNode
  className?: string
}) {
  const text = message ?? describeError(error)
  const control =
    action ??
    (onRetry ? (
      <Button
        variant="outline"
        size="sm"
        onClick={onRetry}
        disabled={retrying}
        focusableWhenDisabled
        aria-busy={retrying || undefined}
      >
        <RefreshCwIcon
          data-icon="inline-start"
          className={cn(retrying && "animate-spin")}
          aria-hidden
        />
        {retrying ? "Retrying…" : "Retry"}
      </Button>
    ) : null)
  return (
    <div
      role="alert"
      className={cn(
        "grid gap-2 rounded-xl border border-destructive/25 bg-danger-bg p-4",
        className
      )}
    >
      <div className="flex items-start gap-2">
        <CircleAlertIcon
          className="mt-0.5 size-4 shrink-0 text-danger-fg"
          aria-hidden
        />
        <div className="grid min-w-0 flex-1 gap-1">
          <p className="text-sm font-medium text-danger-fg">{title}</p>
          <p className="text-sm break-words text-foreground/80">{text}</p>
          {reference ? (
            <p className="text-xs text-muted-foreground">
              Reference{" "}
              <span className="font-mono select-all" translate="no">
                {reference}
              </span>
            </p>
          ) : null}
        </div>
        {control}
      </div>
    </div>
  )
}

/**
 * A pane or section still loading inside a page that has rendered: a
 * spinner and what is coming. First page loads use `PageSkeleton` /
 * the table's `loading` instead.
 */
export function LoadingState({
  label = "Loading…",
  className,
}: {
  label?: string
  className?: string
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-center gap-2 py-6 text-sm text-muted-foreground",
        className
      )}
    >
      <Spinner aria-hidden />
      {label}
    </div>
  )
}

/**
 * A table's empty row when filters exclude everything: one line. The way
 * out is the filter bar's own "Clear filters" (always on screen while a
 * filter is set), so the row carries no second Clear button. `what` is the
 * plural as the panel spells it ("jobs", or "Projects" for a named entity).
 */
export function NoMatches({ what = "rows" }: { what?: string }) {
  return <span>No {what} match these filters.</span>
}

/**
 * Raw output from the backend (an exception, a response body). Monospace,
 * wrapped, height-capped, copyable.
 */
export function ErrorBlock({
  children,
  label = "error output",
  className,
}: {
  children: string
  label?: string
  className?: string
}) {
  return (
    <div className={cn("relative", className)}>
      <pre
        tabIndex={0}
        role="region"
        aria-label={label}
        translate="no"
        className="max-h-56 overflow-auto rounded-lg border bg-muted/50 p-3 pr-10 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {children}
      </pre>
      <div className="absolute top-1.5 right-1.5">
        <CopyButton value={children} label={label} size="icon-xs" />
      </div>
    </div>
  )
}

/**
 * First-load skeletons, shaped like the screen they stand in for. Pass the
 * parts the screen really has, so nothing jumps when the data arrives:
 * every block has the final element's height (title 32px, controls 32px,
 * table header 36px, rows 44px, a facts strip 66px).
 */
export function PageSkeleton({
  header = true,
  back,
  actions = false,
  filters,
  stats = false,
  rows = 6,
  rowHeight = "h-6",
  variant = "list",
}: {
  /** A title block. Off when the page already rendered its PageHeader. */
  header?: boolean
  /** The "← Back to …" button above the title (default: on for `detail`). */
  back?: boolean
  /** A button at the title row's right. */
  actions?: boolean
  /** A filter row above a list (default: on for `list`). */
  filters?: boolean
  /** A row of four stat tiles. */
  stats?: boolean
  rows?: number
  /** The content height inside each 44px row; two-line rows `h-9`. */
  rowHeight?: string
  /** list: a table. detail: a facts strip plus a card. form: label/input pairs. */
  variant?: "list" | "detail" | "form"
}) {
  const showBack = back ?? variant === "detail"
  const showFilters = filters ?? variant === "list"
  return (
    <div
      className="grid gap-8"
      role="status"
      aria-busy="true"
      aria-label="Loading…"
    >
      {header ? (
        <div className="grid gap-3">
          {showBack ? <Skeleton className="h-7 w-36" /> : null}
          <div className="grid gap-1">
            {/* Widths as w-full + max-w, so the bars give way on a phone:
                a fixed width counts in the min-content, and a skeleton in an
                auto-sized column (a grid, a figure) would widen the page. */}
            <div className="flex items-center justify-between gap-3 sm:gap-6">
              <Skeleton className="h-8 w-full max-w-56 min-w-0" />
              {actions ? <Skeleton className="h-8 w-28 shrink-0" /> : null}
            </div>
            <Skeleton className="h-4 w-full max-w-80" />
          </div>
        </div>
      ) : null}
      {stats || variant === "detail" ? (
        <Skeleton
          className={cn(
            "rounded-xl",
            variant === "detail" ? "h-[66px]" : "h-24"
          )}
        />
      ) : null}
      {variant === "list" ? (
        <div className="grid gap-3">
          {showFilters ? (
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
              <Skeleton className="h-8 w-64 max-w-full" />
              <Skeleton className="h-8 w-36" />
              <Skeleton className="h-8 w-36" />
            </div>
          ) : null}
          <div className="overflow-hidden surface">
            <div className="h-9 border-b bg-table-tint" />
            {Array.from({ length: rows }, (_, index) => (
              <div
                key={index}
                className="flex min-h-11 items-center border-b px-4 py-2.5 last:border-b-0"
              >
                <Skeleton className={cn("w-full", rowHeight)} />
              </div>
            ))}
          </div>
        </div>
      ) : variant === "detail" ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : (
        <div className="grid max-w-xl gap-5">
          {Array.from({ length: rows }, (_, index) => (
            <div key={index} className="grid gap-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-8 w-full" />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
