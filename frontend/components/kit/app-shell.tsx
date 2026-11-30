import { Suspense, type ComponentType } from "react"

import { CommandPalette } from "@/components/kit/command-palette"
import { NavTrailRecorder } from "@/components/kit/nav-trail"

import {
  ShellBreadcrumb,
  ShellNav,
  ShellScrollReset,
  SkipLink,
  type NavGroup,
} from "@/components/kit/shell-nav"
import { SidebarAutoCollapse } from "@/components/kit/sidebar-auto-collapse"
import { ThemeToggle } from "@/components/kit/theme-toggle"
import { Separator } from "@/components/ui/separator"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import type { PaletteEntry } from "@/lib/commands"
import { cn } from "@/lib/utils"

export type { NavGroup, NavItem } from "@/components/kit/shell-nav"

/**
 * The product icon: a lucide icon, or one generated from the kit's extra sets
 * with `bin/icon add <set>/<name>` (DESIGN.md › Icons). Both take these props.
 */
export type ProductIcon = ComponentType<{
  className?: string
  "aria-hidden"?: boolean | "true" | "false"
}>

/**
 * The shell every panel (and this showcase) uses: a sidebar headed by the
 * product's icon and name on one line, grouped navigation, an optional footer,
 * plus a slim top bar with the sidebar toggle, the breadcrumb, and page-wide
 * actions.
 *
 * - Tablets (md to lg): folded to the icon rail (`autoCollapse`), given back
 *   at lg.
 * - Desktop: collapses to an icon rail (⌘B / Ctrl+B). The sidebar writes its
 *   state to the `sidebar_state` cookie; a layout that reads it and passes
 *   `defaultOpen` restores it on reload (the demo does; the static docs don't).
 * - Phones: the sidebar becomes a sheet opened from the top bar.
 * - The page itself never scrolls: the shell is one screen tall and only the
 *   content under the top bar scrolls (`data-slot="main-scroll"`). So the top
 *   bar can't be dragged away by overscroll, and the scrollbar starts below it.
 * - `collapsible="offcanvas"` when nav items have no icons (docs).
 * - `commandPalette` mounts the ⌘K palette (CommandPalette) and its search
 *   button in the top bar: the nav, recent pages, the theme, and whatever
 *   the page registers with `useCommands`.
 */
export function AppShell({
  product,
  icon: Icon,
  home = "/",
  nav,
  footer,
  actions,
  collapsible = "icon",
  contained = true,
  defaultOpen = true,
  crumbs,
  breadcrumb,
  autoCollapse,
  commandPalette = false,
  paletteIndex,
  paletteCommandGroups,
  children,
}: {
  /** The project's name, as it is spelled everywhere else. One line, no subtitle. */
  product: string
  /** Every project has one (DESIGN.md › Icons). */
  icon: ProductIcon
  home?: string
  nav: NavGroup[]
  /** Bottom of the sidebar, e.g. <OperatorBadge>. No sign-out: auth is the proxy's mTLS. */
  footer?: React.ReactNode
  /** Right side of the top bar, before the theme toggle. */
  actions?: React.ReactNode
  collapsible?: "icon" | "offcanvas"
  /** Expanded on first render; pass the `sidebar_state` cookie to restore it. */
  defaultOpen?: boolean
  /** Names for path segments in the breadcrumb, e.g. { new: "New node" }. */
  crumbs?: Record<string, string>
  /**
   * Replaces the default breadcrumb, e.g. one whose segment names pages can
   * set at runtime (a detail page naming its numeric id).
   */
  breadcrumb?: React.ReactNode
  /**
   * Fold the sidebar between md and lg (SidebarAutoCollapse), so a tablet
   * keeps the page's width. Default: on for the icon rail, off for
   * `offcanvas`, where folding hides the nav entirely (opt in with `true`).
   */
  autoCollapse?: boolean
  /** ⌘K / Ctrl+K: the command palette, and its button in the top bar. */
  commandPalette?: boolean
  /** Extra static palette rows: a docs site's section headings (`PaletteEntry`). */
  paletteIndex?: readonly PaletteEntry[]
  /** Only page commands in these groups show in the palette; default all. */
  paletteCommandGroups?: readonly string[]
  /** Wrap children in PAGE_CONTAINER. Off for pages with their own column. */
  contained?: boolean
  children: React.ReactNode
}) {
  return (
    <SidebarProvider
      defaultOpen={defaultOpen}
      // overflow-clip, not -hidden: a hidden box is still a scroll container,
      // so a #hash jump would scroll it (and the top bar off screen) as well
      // as #main. A clipped box can't scroll; only #main does.
      className="h-dvh overflow-clip"
    >
      {/* The skip link is invisible until focused, then a pill: not clickable text. */}
      <SkipLink />
      {(autoCollapse ?? collapsible === "icon") ? (
        <SidebarAutoCollapse />
      ) : null}
      <Sidebar collapsible={collapsible}>
        {/* No lines around header and footer; shadcn's p-2 around the
            product mark and the operator, so both sit 16px in (8px in the
            icon rail, the padding animated with the fold). */}
        <SidebarHeader>
          <ProductMark product={product} icon={Icon} />
        </SidebarHeader>
        <SidebarContent>
          <ShellNav groups={nav} home={home} />
        </SidebarContent>
        {footer ? <SidebarFooter>{footer}</SidebarFooter> : null}
        {/* No SidebarRail: the sidebar folds only from the top bar's toggle
            (or ⌘B), never from a hover strip along its edge. */}
      </Sidebar>
      {/* min-w-0: a flex item, or wide code and tables would widen the page. */}
      <SidebarInset className="h-dvh min-w-0 overflow-clip">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-shell-line bg-background px-3">
          {/* 32px like every other top-bar control (theme toggle, actions). */}
          <SidebarTrigger className="size-8" />
          <Separator
            orientation="vertical"
            className="mr-1 data-vertical:h-4 data-vertical:self-center"
          />
          {breadcrumb ?? (
            <ShellBreadcrumb groups={nav} home={home} labels={crumbs} />
          )}
          <div className="ml-auto flex items-center gap-1">
            {commandPalette ? (
              <CommandPalette
                nav={nav}
                index={paletteIndex}
                commandGroups={paletteCommandGroups}
              />
            ) : null}
            {actions}
            <ThemeToggle />
          </div>
        </header>
        <ShellScrollReset />
        {/* The "Back to …" trail and toasts closing on page change; it reads
            the search params, so it waits in its own Suspense boundary. */}
        <Suspense fallback={null}>
          <NavTrailRecorder />
        </Suspense>
        {/* The one scroller. Focusable, so the skip link lands where arrow keys scroll.
            kit.css [data-slot=main-scroll] sets its gutter and overscroll. */}
        <div
          id="main"
          data-slot="main-scroll"
          tabIndex={-1}
          className="min-h-0 flex-1 overflow-y-auto outline-none"
        >
          <div
            className={cn(contained && cn(PAGE_CONTAINER, "animate-page-in"))}
          >
            {children}
          </div>
        </div>
        {/* The footer band under the scroller: a page's FormBar moves here,
            so it never scrolls or bounces, and the scrollbar ends above it. */}
        <div id="shell-foot" data-slot="shell-foot" className="shrink-0" />
      </SidebarInset>
    </SidebarProvider>
  )
}

/**
 * The sidebar's header: the product icon on an amber tile and the name on one
 * line. A label, not a link: the nav's first item already goes home. In the
 * icon rail only the tile shows.
 */
export function ProductMark({
  product,
  icon: Icon,
}: {
  product: string
  icon: ProductIcon
}) {
  return (
    <div className="flex h-12 min-w-0 items-center gap-2 overflow-hidden px-2 transition-[padding] duration-200 ease-linear group-data-[collapsible=icon]:overflow-visible group-data-[collapsible=icon]:px-0">
      <span className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <Icon className="size-4.5" aria-hidden />
      </span>
      <span
        // The product's name, never machine-translated.
        translate="no"
        className="min-w-0 truncate text-base font-semibold tracking-tight group-data-[collapsible=icon]:hidden"
      >
        {product}
      </span>
    </div>
  )
}

/** Every panel page sits in this column. */
// 96rem, so a 1536/1920 screen is used (two-column detail pages) instead of
// a narrow column with a hole on the right. Prose keeps its own max-w-prose.
// [&>*]:min-w-0: grid items default to min-width:auto, so a page whose
// content has a wide min-content (a table, a long mono line) would push past
// the gutter on phones instead of shrinking to the column.
export const PAGE_CONTAINER =
  "mx-auto grid w-full max-w-[96rem] gap-8 px-4 pt-6 pb-6 sm:px-6 lg:px-8 [&>*]:min-w-0"
