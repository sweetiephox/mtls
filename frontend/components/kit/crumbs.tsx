"use client"

import { useLayoutEffect } from "react"
import { usePathname } from "next/navigation"

import { usePanel } from "@/components/kit/panel-context"
import { ShellBreadcrumb, type NavGroup } from "@/components/kit/shell-nav"

/**
 * Names a path segment in the top bar's breadcrumb from inside a page, e.g.
 * a record id with its name: `<SetCrumb segment="78" label="Nightly backup" />`.
 * Renders nothing; the name goes away when the page unmounts. Needs a
 * PanelProvider and `AppShell breadcrumb={<PanelBreadcrumb … />}`.
 */
export function SetCrumb({
  segment,
  label,
}: {
  segment: string
  label: string
}) {
  const { setCrumb } = usePanel()
  // Before paint: on client navigation the raw segment (an id) never shows
  // for a frame before its name.
  useLayoutEffect(() => {
    setCrumb(segment, label)
    return () => setCrumb(segment, null)
  }, [segment, label, setCrumb])
  return null
}

/**
 * For not-found pages: names the address's last segment "Not found", so a
 * numeric id that no page will ever name does not leave an invisible
 * placeholder after a dangling chevron.
 */
export function NotFoundCrumb() {
  const pathname = usePathname()
  const last = pathname.split("/").filter(Boolean).at(-1)
  // The breadcrumb looks segments up as they appear in the path (raw).
  return last ? <SetCrumb segment={last} label="Not found" /> : null
}

/**
 * The kit breadcrumb with the names pages registered through SetCrumb.
 * `hidden` lists path parts that have no page of their own (a region or
 * a grouping segment): /reports/teams/6 with `hidden={["teams"]}` reads
 * "Reports / <team>".
 */
export function PanelBreadcrumb({
  groups,
  home,
  labels,
  hidden = [],
}: {
  groups: NavGroup[]
  home: string
  labels?: Record<string, string>
  hidden?: readonly string[]
}) {
  const { crumbs } = usePanel()
  const hide = Object.fromEntries(hidden.map((segment) => [segment, ""]))
  return (
    <ShellBreadcrumb
      groups={groups}
      home={home}
      labels={{ ...hide, ...labels, ...crumbs }}
    />
  )
}
