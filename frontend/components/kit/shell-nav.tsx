"use client"

import { Fragment, useEffect, useRef } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { IntentLink } from "@/components/kit/row-link"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"

export type NavItem = {
  href: string
  label: string
  /** A rendered icon, e.g. <BugIcon />. Elements cross the server/client line; components don’t. */
  icon?: React.ReactNode
  /**
   * A count that needs attention: failing nodes, drafts. A node (a client
   * component) keeps it live; render nothing at zero.
   */
  badge?: React.ReactNode
  /**
   * What the badge counts, in words: "32 need attention". Read by screen
   * readers with the link, and shown in the icon rail's tooltip
   * ("Nodes · 32 need attention"), where the count itself is a dot.
   */
  badgeLabel?: React.ReactNode
}

export type NavGroup = { label?: string; items: NavItem[] }

/**
 * The one active href: the longest nav link the path sits under. Sidebar
 * links are sections; create, edit and detail pages live under their
 * section’s path (/nodes/new, /nodes/ams-edge-01) and keep it lit.
 */
function useActiveHref(groups: NavGroup[], home: string) {
  const pathname = usePathname()
  const matches = (href: string) =>
    href === home
      ? pathname === href
      : pathname === href || pathname.startsWith(`${href}/`)
  return groups
    .flatMap((group) => group.items.map((item) => item.href))
    .filter(matches)
    .sort((x, y) => y.length - x.length)[0]
}

/** Sidebar navigation. Real links, so middle-click and new-tab keep working. */
export function ShellNav({
  groups,
  home,
}: {
  groups: NavGroup[]
  home: string
}) {
  const activeHref = useActiveHref(groups, home)
  const { setOpenMobile } = useSidebar()

  return groups.map((group, index) => (
    <SidebarGroup key={group.label ?? index}>
      {group.label ? (
        <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
      ) : null}
      <SidebarGroupContent>
        <SidebarMenu>
          {group.items.map((item) => {
            const active = item.href === activeHref
            const hasBadge =
              item.badge !== undefined &&
              item.badge !== null &&
              item.badge !== "" &&
              item.badge !== false
            const badgeText = hasBadge ? (item.badgeLabel ?? item.badge) : null
            return (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton
                  isActive={active}
                  tooltip={
                    hasBadge
                      ? {
                          children: (
                            <>
                              {item.label} · {badgeText}
                            </>
                          ),
                        }
                      : item.label
                  }
                  render={
                    // On intent, not on sight: the sidebar re-renders on
                    // every refresh of a polled page (IntentLink).
                    <IntentLink
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setOpenMobile(false)}
                    />
                  }
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {hasBadge ? (
                    <span className="sr-only">, {badgeText}</span>
                  ) : null}
                </SidebarMenuButton>
                {hasBadge ? (
                  <>
                    <SidebarMenuBadge className="tabular-nums" aria-hidden>
                      {item.badge}
                    </SidebarMenuBadge>
                    {/* The icon rail has no room for the count: a dot on
                        the icon, the count and its words in the tooltip. */}
                    <span
                      data-slot="sidebar-menu-dot"
                      aria-hidden
                      className="pointer-events-none absolute top-1 right-1 hidden size-2 rounded-full bg-warn ring-2 ring-sidebar group-data-[collapsible=icon]:block"
                    />
                  </>
                ) : null}
              </SidebarMenuItem>
            )
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  ))
}

function decode(part: string) {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

/** Segments that are ids, not words: digits, 8+ hex characters, a UUID. */
const ID_SEGMENT =
  /^(\d+|[0-9a-f]{8,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i

/** Default names for path segments under a section. Anything else is shown decoded, as is. */
const SEGMENT_LABELS: Record<string, string> = { new: "New", edit: "Edit" }

/**
 * The top bar’s breadcrumb: group / section / sub-pages, built from the nav
 * and the path. /nodes/ams-edge-01/edit reads “Fleet / Nodes / ams-edge-01 / Edit”.
 * The group is a label; ancestors are ghost-button links (no clickable
 * text) and the current page is a label. Drawn by `BreadcrumbTrail`.
 *
 * - A label of `""` hides that segment (a path part with no page of its
 *   own, e.g. `squads` in /reports/squads/6).
 * - An id segment (digits, a hex serial or hash of 8+ characters, a UUID)
 *   waits for the page to name it (SetCrumb) instead of flashing the raw id
 *   first: it holds its place, invisible, until named.
 * - Phones show the last crumb only; below lg the middle crumbs drop out.
 *   Each crumb carries its full text in `title` when it truncates.
 */
export function ShellBreadcrumb({
  groups,
  home,
  labels,
}: {
  groups: NavGroup[]
  home: string
  labels?: Record<string, string>
}) {
  const pathname = usePathname()
  const activeHref = useActiveHref(groups, home)
  const group = groups.find((g) => g.items.some((i) => i.href === activeHref))
  const item = group?.items.find((i) => i.href === activeHref)
  if (!group || !item) return null

  const names = { ...SEGMENT_LABELS, ...labels }
  const rest =
    item.href === home
      ? []
      : pathname.slice(item.href.length).split("/").filter(Boolean)
  const crumbs = [
    { href: item.href, label: item.label, pending: false },
    ...rest.map((part, index) => {
      const named = Object.hasOwn(names, part)
      return {
        href: `${item.href}/${rest.slice(0, index + 1).join("/")}`,
        label: named ? names[part] : decode(part),
        // An id waits (invisible, width kept) for the page to name it
        // through SetCrumb, on first load and on client navigation alike,
        // so "1" or a certificate serial never flashes before its name.
        pending: !named && ID_SEGMENT.test(part),
      }
    }),
  ].filter((crumb) => crumb.label !== "")

  return <BreadcrumbTrail group={group.label} crumbs={crumbs} />
}

export type Crumb = {
  href: string
  label: string
  /** Holds its place, invisible, until a page names it (SetCrumb). */
  pending?: boolean
}

/**
 * The breadcrumb as drawn: the group label, then the crumbs, the last one
 * the current page. ShellBreadcrumb builds the crumbs from the path; use
 * this directly only to show a trail outside the top bar (docs, previews).
 */
export function BreadcrumbTrail({
  group,
  crumbs,
}: {
  group?: string
  crumbs: Crumb[]
}) {
  const last = crumbs.length - 1
  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap text-sm">
        {group ? (
          <>
            <BreadcrumbItem className="hidden lg:inline-flex">
              {group}
            </BreadcrumbItem>
            <BreadcrumbSeparator className="hidden lg:inline-flex" />
          </>
        ) : null}
        {crumbs.map((crumb, index) => {
          // Phones: the last crumb. Tablets: first and last. lg: all.
          const shown =
            index === last
              ? ""
              : index === 0
                ? "hidden sm:inline-flex"
                : "hidden lg:inline-flex"
          return (
            <Fragment key={crumb.href}>
              <BreadcrumbItem className={cn("min-w-0", shown)}>
                {crumb.pending ? (
                  <span className="invisible" aria-hidden>
                    {crumb.label}
                  </span>
                ) : index === last ? (
                  <BreadcrumbPage
                    className="truncate font-medium"
                    title={crumb.label}
                  >
                    {crumb.label}
                  </BreadcrumbPage>
                ) : (
                  // An ancestor is a muted crumb that brightens on hover (no
                  // surface, no underline), as in the mTLS panel; the focus
                  // ring marks it for the keyboard.
                  <BreadcrumbLink
                    render={<Link href={crumb.href} />}
                    className="max-w-48 truncate rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    title={crumb.label}
                  >
                    {crumb.label}
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
              {index < last ? <BreadcrumbSeparator className={shown} /> : null}
            </Fragment>
          )
        })}
      </BreadcrumbList>
    </Breadcrumb>
  )
}

/**
 * A new page starts at the top. Next scrolls the window on navigation, but the
 * shell's content area is its own scroller, so reset it per pathname. Search
 * params (filters, page) keep their position.
 */
export function ShellScrollReset() {
  const pathname = usePathname()
  // The path focus was last placed for: the first load and React's dev
  // double-run of effects (same path) must not move focus to the h1.
  const handled = useRef(pathname)
  useEffect(() => {
    const main = document.getElementById("main")
    main?.scrollTo({ top: 0 })
    // A client navigation leaves focus on <body> (the link that had it is
    // gone): move it to the new page, so keyboard users start there instead
    // of tabbing through the shell again. Not on the first load (the
    // browser's own start), and never away from a field the page focused
    // itself (autoFocus on a /new form).
    if (handled.current === pathname) return
    let observer: MutationObserver | null = null
    let giveUp = 0
    const frame = window.requestAnimationFrame(() => {
      // Marked here, not before: a cancelled frame (dev double-run) must
      // leave the path unhandled for the second run.
      handled.current = pathname
      const active = document.activeElement
      if (active && active !== document.body && main?.contains(active)) return
      const heading = main?.querySelector<HTMLElement>("h1")
      const target = heading ?? main
      if (!target) return
      if (target === heading && !heading.hasAttribute("tabindex"))
        heading.setAttribute("tabindex", "-1")
      target.focus({ preventScroll: true })
      if (heading || !main) return
      // A loading skeleton has no title yet: hand focus on to the h1 when
      // the page streams in, if the reader hasn't moved on meanwhile.
      observer = new MutationObserver(() => {
        const h1 = main.querySelector<HTMLElement>("h1")
        if (!h1) return
        observer?.disconnect()
        if (document.activeElement === main) h1.focus({ preventScroll: true })
      })
      observer.observe(main, { childList: true, subtree: true })
      giveUp = window.setTimeout(() => observer?.disconnect(), 10_000)
    })
    return () => {
      window.cancelAnimationFrame(frame)
      observer?.disconnect()
      window.clearTimeout(giveUp)
    }
  }, [pathname])
  return null
}

/**
 * "Skip to content": invisible until focused, then a pill. Moves focus to
 * the page (its h1, else the scroller) without adding `#main` to the URL.
 */
export function SkipLink() {
  return (
    <button
      type="button"
      onClick={() => {
        const main = document.getElementById("main")
        const target = main?.querySelector<HTMLElement>("h1") ?? main
        if (!target) return
        if (target !== main && !target.hasAttribute("tabindex"))
          target.setAttribute("tabindex", "-1")
        target.focus({ preventScroll: true })
        target.scrollIntoView({ block: "nearest" })
      }}
      className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:ring-3 focus:ring-ring/50"
    >
      Skip to content
    </button>
  )
}
