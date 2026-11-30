import { Fragment, Suspense } from "react"
import Link from "next/link"
import { ArrowLeftIcon } from "lucide-react"

import { BackButton } from "@/components/kit/nav-trail"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/**
 * The top of every screen: an optional "← Back to <parent>" button (it
 * retraces the tab's journey; the breadcrumb's ancestors jump to a
 * section), a title, one muted line under it, and actions on the right. Identifiers (node, pool, job names) set
 * `mono` so they read as the exact string the backend uses.
 *
 * `status` (Freshness, a live line) sits under the actions, right-aligned
 * beside the description: its text changes width every second, and inside
 * the actions row it would push the buttons around. On phones it takes its
 * own line under everything else.
 */
export function PageHeader({
  title,
  description,
  back,
  actions,
  status,
  meta,
  mono = false,
  className,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  back?: { href: string; label: string }
  actions?: React.ReactNode
  /** A live line under the actions, such as Freshness. */
  status?: React.ReactNode
  /** Badges next to the title: status, region, mode. */
  meta?: React.ReactNode
  mono?: boolean
  className?: string
}) {
  return (
    // Off-row badges (status, region, tags by the title) take the regular
    // size (DESIGN.md §6 Badges).
    <header
      data-badge-size="regular"
      className={cn("grid grid-cols-[minmax(0,1fr)] gap-3", className)}
    >
      {back ? (
        // Retraces the journey (the page this tab came from, with its
        // filters); `back` is the fallback for a deep link or a reload.
        <Suspense fallback={<StaticBack back={back} />}>
          <BackButton fallback={back} />
        </Suspense>
      ) : null}
      {/* Title + meta left, actions right on the title's 32px line, the
          description under both (full width). One action stays on the
          title line at every width; below lg two or more go below the
          description (below lg, so a tablet never squeezes the title into
          a column), so the description never gets pushed away from its
          title. */}
      <div
        className={cn(
          "grid gap-x-3 gap-y-1 sm:gap-x-6",
          actions || status
            ? "grid-cols-[minmax(0,1fr)_auto]"
            : "grid-cols-[minmax(0,1fr)]"
        )}
      >
        <div className="col-start-1 row-start-1 flex min-h-8 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {/* tabIndex -1 is rendered, not set later: route changes and the
              skip link focus the h1, and an attribute added by script
              before hydration is a mismatch. */}
          <h1
            tabIndex={-1}
            // A mono title is an identifier (a node, a key): never translated.
            translate={mono ? "no" : undefined}
            className={cn(
              // Every title line is a 32px line box, the actions' height, so a
              // wrapped (mono) title's first line shares the actions' centre.
              "max-w-full min-w-0 text-2xl leading-8 font-semibold tracking-tight text-balance [overflow-wrap:anywhere] outline-none",
              mono && "font-mono text-xl leading-8 tracking-normal"
            )}
          >
            {typeof title === "string" ? withBreaks(title) : title}
          </h1>
          {meta ? <span className="contents">{meta}</span> : null}
        </div>
        {actions ? (
          <div
            data-slot="page-actions"
            className={cn(
              "col-start-2 row-start-1 flex min-h-8 max-w-full flex-wrap items-center justify-end gap-2 self-start",
              "max-lg:has-[>:nth-child(2)]:col-span-2 max-lg:has-[>:nth-child(2)]:col-start-1 max-lg:has-[>:nth-child(2)]:row-start-3 max-lg:has-[>:nth-child(2)]:mt-2 max-lg:has-[>:nth-child(2)]:justify-start"
            )}
          >
            {actions}
          </div>
        ) : null}
        {description ? (
          <p
            className={cn(
              "row-start-2 max-w-3xl text-sm text-muted-foreground",
              status ? "col-start-1 max-sm:col-span-2" : "col-span-full"
            )}
          >
            {description}
          </p>
        ) : null}
        {status ? (
          <div
            data-slot="page-status"
            className="col-start-2 row-start-2 flex min-h-6 items-center justify-end self-start text-sm max-sm:col-span-2 max-sm:col-start-1 max-sm:row-start-4 max-sm:justify-start"
          >
            {status}
          </div>
        ) : null}
      </div>
    </header>
  )
}

function StaticBack({ back }: { back: { href: string; label: string } }) {
  return (
    <Button
      variant="outline"
      size="sm"
      nativeButton={false}
      className="w-fit"
      render={<Link href={back.href} />}
    >
      <ArrowLeftIcon data-icon="inline-start" aria-hidden />
      Back to {back.label}
    </Button>
  )
}

/** Identifiers have no spaces: let them wrap after `_ . - &` first (never inside a "14:00"). */
function withBreaks(text: string) {
  const parts = text.split(/(?<=[_.\-&])/)
  return parts.map((part, i) => (
    <Fragment key={i}>
      {part}
      {i < parts.length - 1 ? <wbr /> : null}
    </Fragment>
  ))
}

/** A titled block inside a page, for content that doesn’t need a Card. */
export function Section({
  id,
  title,
  description,
  actions,
  children,
  className,
}: {
  /** Anchor id for the section; its h2 gets `<id>-title` and labels the region. */
  id?: string
  title: string
  description?: React.ReactNode
  actions?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  const titleId = id ? `${id}-title` : undefined
  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className={cn("grid grid-cols-[minmax(0,1fr)] gap-3", className)}
    >
      {/* Title left, actions right and top-aligned with the title; the
          actions never wrap under the description at sm and up. Below sm
          they take their own line and may wrap (never wider than the page). */}
      <div
        data-badge-size="regular"
        className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 sm:flex-nowrap"
      >
        {/* On phones the title claims 12rem before the actions may share its
            line, so long actions drop below instead of squeezing it. */}
        <div className="grid min-w-0 flex-[1_1_12rem] gap-0.5 sm:basis-0">
          {/* A 32px line, the actions' row height: 28px (sm) and 32px
              (default, Segmented) actions both centre on it. */}
          <h2
            id={titleId}
            className="text-base leading-8 font-semibold text-balance"
          >
            {title}
          </h2>
          {description ? (
            <p className="max-w-3xl text-sm text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex min-h-8 max-w-full min-w-0 flex-wrap items-center gap-2 sm:shrink-0">
            {actions}
          </div>
        ) : null}
      </div>
      {children}
    </section>
  )
}
