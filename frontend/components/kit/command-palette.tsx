"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import dynamic from "next/dynamic"
import { SearchIcon } from "lucide-react"

import type { NavGroup } from "@/components/kit/shell-nav"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { onOpenPalette, type PaletteEntry } from "@/lib/commands"
import {
  isBareKey,
  isPaletteShortcut,
  isTypingTarget,
  slashSearchTarget,
} from "@/lib/shortcuts"

const loadBody = () => import("./command-palette-body")

/**
 * The list (cmdk, ~20 kB gzipped with its own dialog code) loads on demand:
 * in an idle moment after the page, or at the first open, whichever comes
 * first. Until then the dialog holds the search row's height.
 */
const Body = dynamic(loadBody, {
  ssr: false,
  loading: () => <div className="h-9" aria-busy />,
})

const noop = () => () => {}
const isMac = () =>
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

/**
 * ⌘K / Ctrl+K (DESIGN.md §7 Shell and navigation): a search over the panel's
 * pages, the panel's entities (`usePaletteSearch`), the current page's own
 * commands (`useCommands`), the pages visited lately in this tab, an
 * optional static index (`index`: docs sections), and the theme. Mounted by
 * `AppShell commandPalette`, which also puts its button with the ⌘K hint in
 * the top bar.
 *
 * - ⌘K / Ctrl+K toggles it from anywhere, inputs included (a chord, like
 *   ⌘B for the sidebar).
 * - `/` opens it on a page with no list search (SearchInput owns `/` where
 *   there is one). Never while typing; inside the palette `/` and `d` are
 *   just letters typed into its search.
 * - Entity searches run as you type (debounced, aborted when superseded),
 *   grouped under the entity's name, with a "Search nodes for '…'" row
 *   when the source gives a `listHref`.
 * - Enter runs the highlighted row; the palette closes first, then the
 *   command runs, so a command that opens a dialog gets the focus.
 * - Esc closes it and focus goes back where it was.
 */
export function CommandPalette({
  nav,
  index,
  commandGroups,
}: {
  nav: NavGroup[]
  /** Extra static rows (docs sections, reference pages), grouped by `group`. */
  index?: readonly PaletteEntry[]
  /**
   * Only page commands in these groups are listed; default all. A docs site
   * whose live examples register demo commands lists just its "Example" group.
   */
  commandGroups?: readonly string[]
}) {
  const [open, setOpen] = useState(false)
  const mac = useSyncExternalStore(noop, isMac, () => true)
  useEffect(() => {
    // Off the first load, ready before the reader reaches for ⌘K.
    const idle =
      window.requestIdleCallback ??
      ((run: () => void) => window.setTimeout(run, 1500))
    const id = idle(() => void loadBody())
    return () => (window.cancelIdleCallback ?? window.clearTimeout)(id)
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.isComposing) return
      if (isPaletteShortcut(event)) {
        event.preventDefault()
        setOpen((current) => !current)
        return
      }
      // `/` is the page's search box where it has one (SearchInput); the
      // palette is the search everywhere else.
      if (!isBareKey(event, "/") || event.defaultPrevented) return
      if (
        isTypingTarget(event.target) ||
        isTypingTarget(document.activeElement)
      )
        return
      // A search box on screen, or a phone filter sheet holding one, takes it.
      if (slashSearchTarget()) return
      event.preventDefault()
      setOpen(true)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  useEffect(() => onOpenPalette(() => setOpen(true)), [])

  return (
    <>
      {/* Ghost and 32px like every other top-bar control (the sidebar
          toggle, the theme toggle); icon-only on phones. */}
      <Button
        variant="ghost"
        className="text-muted-foreground max-sm:w-8 max-sm:px-0!"
        // Starts with the visible word, so voice control finds it (label in name).
        aria-label="Search pages and actions"
        aria-keyshortcuts="Meta+K Control+K"
        onClick={() => setOpen(true)}
      >
        <SearchIcon data-icon="inline-start" aria-hidden />
        <span className="max-sm:hidden">Search</span>
        <KbdGroup className="ml-1 max-sm:hidden" aria-hidden>
          <Kbd>{mac ? "⌘" : "Ctrl"}</Kbd>
          <Kbd>K</Kbd>
        </KbdGroup>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          showCloseButton={false}
          className="top-[12dvh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg"
        >
          <DialogTitle className="sr-only">Command palette</DialogTitle>
          <DialogDescription className="sr-only">
            Search pages and actions. Arrow keys move, Enter runs, Escape
            closes.
          </DialogDescription>
          <Body
            nav={nav}
            index={index}
            commandGroups={commandGroups}
            open={open}
            onClose={() => setOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </>
  )
}
