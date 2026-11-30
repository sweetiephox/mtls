"use client"

// The palette's list (cmdk), loaded on demand by command-palette.tsx: the
// trigger, the shortcuts and the dialog stay in the shared bundle, this
// stays out of it. Keep the two files together.

import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { usePathname } from "next/navigation"
import {
  CornerDownRightIcon,
  FileTextIcon,
  HistoryIcon,
  LoaderCircleIcon,
  MonitorIcon,
  MoonIcon,
  SearchIcon,
  SunIcon,
} from "lucide-react"
import { useTheme } from "next-themes"

import { trailLabel, useTrailEntries } from "@/components/kit/nav-trail"
import type { NavGroup } from "@/components/kit/shell-nav"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command"
import {
  getCommands,
  getPaletteSearches,
  getServerCommands,
  getServerPaletteSearches,
  paletteFilter,
  recentFilters,
  subscribeCommands,
  subscribePaletteSearches,
  type Command as PaletteCommand,
  type PaletteEntry,
  type PaletteSearch,
  type PaletteSearchItem,
} from "@/lib/commands"
import { safeHref } from "@/lib/safe-href"
import { useGuardedPush } from "@/components/kit/leave-guard"
import { waitOutMinimum } from "@/lib/min-duration"

const THEMES = [
  { value: "light", label: "Light theme", icon: SunIcon },
  { value: "dark", label: "Dark theme", icon: MoonIcon },
  { value: "system", label: "Follow the system theme", icon: MonitorIcon },
] as const

const RECENT_LIMIT = 5
const SEARCH_DEBOUNCE_MS = 200

/** Entity results are the source's own matches: never filtered again. */
const SEARCH_PREFIX = "search:"
const filter = (value: string, search: string, keywords?: string[]) =>
  value.startsWith(SEARCH_PREFIX) ? 1 : paletteFilter(value, search, keywords)

type SearchResult = {
  query: string
  status: "loading" | "done" | "failed"
  items: readonly PaletteSearchItem[]
}

/**
 * Runs every registered entity search for `query`, debounced; a newer
 * query or closing the palette aborts the requests still running.
 */
function useEntitySearch(
  sources: readonly PaletteSearch[],
  query: string,
  open: boolean,
  onResults: (
    source: PaletteSearch,
    items: readonly PaletteSearchItem[]
  ) => void
) {
  const [results, setResults] = useState<Record<string, SearchResult>>({})
  const latestOnResults = useRef(onResults)
  useEffect(() => {
    latestOnResults.current = onResults
  })
  const text = query.trim()
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const active = sources.filter((s) => text.length >= (s.minLength ?? 2))
    // Mark them loading at once (the list keeps the last answer meanwhile).
    const start = window.setTimeout(() => {
      setResults((current) => {
        const next: Record<string, SearchResult> = {}
        for (const source of active)
          next[source.id] = {
            query: text,
            status: "loading",
            items: current[source.id]?.items ?? [],
          }
        return next
      })
    }, 0)
    // The "searching" row shows from the start: answers wait out its minimum.
    const shownAt = Date.now()
    const timer = window.setTimeout(() => {
      for (const source of active) {
        source
          .search(text, controller.signal)
          .then(
            async (items) => {
              await waitOutMinimum(shownAt, controller.signal)
              return items
            },
            async (error) => {
              await waitOutMinimum(shownAt, controller.signal)
              throw error
            }
          )
          .then(
            (items) => {
              if (controller.signal.aborted) return
              setResults((current) => ({
                ...current,
                [source.id]: { query: text, status: "done", items },
              }))
              latestOnResults.current(source, items)
            },
            () => {
              if (controller.signal.aborted) return
              setResults((current) => ({
                ...current,
                [source.id]: { query: text, status: "failed", items: [] },
              }))
            }
          )
      }
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(start)
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [sources, text, open])
  return open ? results : {}
}

export type PaletteBodyProps = {
  nav: NavGroup[]
  index?: readonly PaletteEntry[]
  commandGroups?: readonly string[]
  /** False while the dialog animates closed. */
  open: boolean
  /** Closes the palette (before a chosen row runs). */
  onClose: () => void
}

export default function CommandPaletteBody({
  nav,
  index,
  commandGroups,
  open,
  onClose,
}: PaletteBodyProps) {
  const [query, setQuery] = useState("")
  // A closing palette forgets what was typed (render-time reset, no effect).
  const [wasOpen, setWasOpen] = useState(open)
  if (wasOpen !== open) {
    setWasOpen(open)
    if (!open) setQuery("")
  }
  const push = useGuardedPush()
  const pathname = usePathname()
  const { theme, setTheme } = useTheme()
  const commands = useSyncExternalStore(
    subscribeCommands,
    getCommands,
    getServerCommands
  )
  const sources = useSyncExternalStore(
    subscribePaletteSearches,
    getPaletteSearches,
    getServerPaletteSearches
  )
  // The highlighted row (cmdk's value), so a search's first result can
  // take over from its "Search … for" row: Enter on "fra-edge-07" opens
  // that node, not the list.
  const [selected, setSelected] = useState("")
  const results = useEntitySearch(sources, query, open, (source, items) => {
    const listRow = `${SEARCH_PREFIX}${source.id}:*`
    if (!items.length) return
    setSelected((current) =>
      current === listRow || current === ""
        ? `${SEARCH_PREFIX}${source.id}:${items[0].id}`
        : current
    )
  })
  const trail = useTrailEntries()

  // The first open mounts this a tick after the dialog took the focus (a
  // lazy component suspends once), so the dialog's initial focus found no
  // input: take it here. Later opens already have it.
  useEffect(() => {
    const input = document.querySelector<HTMLInputElement>(
      "[data-slot=command-input]"
    )
    if (input && document.activeElement !== input) input.focus()
  }, [])

  function choose(action: () => void) {
    onClose()
    // After the close has handed focus back, so the command can move it.
    window.setTimeout(action, 0)
  }
  // Same-origin paths only: a command built from data with an off-site href
  // just closes the palette.
  const go = (href: string) =>
    choose(() => {
      const target = safeHref(href)
      if (target) push(target)
    })
  const runCommand = (command: PaletteCommand) =>
    command.href !== undefined ? go(command.href) : choose(command.run)

  // Page commands by group, in registration order.
  const groups = new Map<string, PaletteCommand[]>()
  for (const command of commands) {
    const group = command.group ?? "This page"
    if (commandGroups && !commandGroups.includes(group)) continue
    groups.set(group, [...(groups.get(group) ?? []), command])
  }
  // The static index by group, in its own order.
  const indexGroups = new Map<string, PaletteEntry[]>()
  for (const entry of index ?? [])
    indexGroups.set(entry.group, [
      ...(indexGroups.get(entry.group) ?? []),
      entry,
    ])
  const text = query.trim()
  const searching = sources.filter(
    (source) => text.length >= (source.minLength ?? 2)
  )
  const found = searching.reduce(
    (n, source) => n + (results[source.id]?.items.length ?? 0),
    0
  )
  const busy = searching.some((source) => results[source.id]?.status !== "done")

  // The latest distinct pages before this one, newest first, that have a
  // title. One that is just a nav link (no filters) is left to the nav.
  const navHrefs = new Set(nav.flatMap((g) => g.items.map((i) => i.href)))
  const seen = new Set<string>([pathname])
  const recent = [...trail]
    .reverse()
    .filter((entry) => {
      if (seen.has(entry.path) || !entry.title) return false
      seen.add(entry.path)
      return !navHrefs.has(entry.url)
    })
    .slice(0, RECENT_LIMIT)
    .map((entry) => {
      const filters = recentFilters(entry.url)
      const title = trailLabel(entry)
      return { ...entry, label: filters ? `${title} · ${filters}` : title }
    })

  // vimBindings off: Ctrl+K is the palette's own toggle.
  return (
    <Command
      label="Search pages and actions"
      filter={filter}
      value={selected}
      onValueChange={setSelected}
      loop
      vimBindings={false}
      className="rounded-none!"
    >
      <CommandInput
        placeholder={
          sources.length
            ? `Search pages, actions, ${sources.map((s) => s.name.toLowerCase()).join(", ")}…`
            : "Search pages and actions…"
        }
        value={query}
        onValueChange={setQuery}
      />
      {/* What the entity searches found, for screen readers. */}
      <p role="status" className="sr-only">
        {searching.length && !busy
          ? `${found} ${found === 1 ? "result" : "results"} found`
          : ""}
      </p>
      <CommandList className="max-h-[min(24rem,60dvh)]">
        <CommandEmpty>Nothing matches.</CommandEmpty>
        {searching.map((source) => {
          const result = results[source.id]
          const status = result?.status ?? "loading"
          return (
            <CommandGroup key={source.id} heading={source.name}>
              {(result?.items ?? []).map((item) => (
                <CommandItem
                  key={item.id}
                  value={`${SEARCH_PREFIX}${source.id}:${item.id}`}
                  keywords={[item.label, ...(item.keywords ?? [])]}
                  onSelect={() => go(item.href)}
                >
                  {source.icon ?? <CornerDownRightIcon aria-hidden />}
                  <span className="min-w-0 truncate">{item.label}</span>
                  {item.detail ? (
                    <span
                      data-slot="command-shortcut"
                      className="ml-auto truncate text-xs text-muted-foreground"
                    >
                      {item.detail}
                    </span>
                  ) : null}
                </CommandItem>
              ))}
              {source.listHref ? (
                <CommandItem
                  value={`${SEARCH_PREFIX}${source.id}:*`}
                  keywords={[`Search ${source.name}`]}
                  onSelect={() => go(source.listHref?.(text) ?? "")}
                >
                  <SearchIcon aria-hidden />
                  <span className="min-w-0 truncate">
                    Search {source.name.toLowerCase()} for “{text}”
                  </span>
                  <SearchState status={status} empty={!result?.items.length} />
                </CommandItem>
              ) : status !== "done" || !result?.items.length ? (
                <div className="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground">
                  <SearchState status={status} empty={!result?.items.length} />
                </div>
              ) : null}
            </CommandGroup>
          )
        })}
        {[...groups].map(([heading, items]) => (
          <CommandGroup key={heading} heading={heading}>
            {items.map((command) => (
              <CommandItem
                key={command.id}
                value={`cmd:${command.id}`}
                keywords={[command.label, ...(command.keywords ?? [])]}
                onSelect={() => runCommand(command)}
              >
                {command.icon ?? <CornerDownRightIcon aria-hidden />}
                {command.label}
                {command.shortcut ? (
                  <CommandShortcut>{command.shortcut}</CommandShortcut>
                ) : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        {recent.length ? (
          <CommandGroup heading="Recent">
            {recent.map((entry) => (
              <CommandItem
                key={entry.path}
                value={`recent:${entry.url}`}
                keywords={[entry.label, entry.path]}
                onSelect={() => go(entry.url)}
              >
                <HistoryIcon aria-hidden />
                <span className="min-w-0 truncate">{entry.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
        {/* The index is long: listed once the reader types. */}
        {(text ? [...indexGroups] : []).map(([heading, entries]) => (
          <CommandGroup key={`index:${heading}`} heading={heading}>
            {entries.map((entry) => (
              <CommandItem
                key={entry.href}
                value={`index:${entry.href}`}
                keywords={[entry.label, heading, ...(entry.keywords ?? [])]}
                onSelect={() => go(entry.href)}
              >
                <FileTextIcon aria-hidden />
                <span className="min-w-0 truncate">{entry.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        {nav.map((group, index) => (
          <CommandGroup
            key={group.label ?? index}
            heading={group.label ?? "Pages"}
          >
            {group.items.map((item) => (
              <CommandItem
                key={item.href}
                value={`nav:${item.href}`}
                keywords={[item.label, group.label ?? ""]}
                data-checked={item.href === pathname || undefined}
                onSelect={() => go(item.href)}
              >
                {item.icon ?? <CornerDownRightIcon aria-hidden />}
                {item.label}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        <CommandGroup heading="Theme">
          {THEMES.map(({ value, label, icon: Icon }) => (
            <CommandItem
              key={value}
              value={`theme:${value}`}
              keywords={[label, "theme", "appearance", "mode"]}
              data-checked={theme === value || undefined}
              onSelect={() => choose(() => setTheme(value))}
            >
              <Icon aria-hidden />
              {label}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}

/** The end of an entity search's row: searching, failed, or nothing found. */
function SearchState({
  status,
  empty,
}: {
  status: SearchResult["status"]
  empty: boolean
}) {
  if (status === "loading")
    return (
      <span
        data-slot="command-shortcut"
        className="ml-auto flex items-center gap-1 text-xs text-muted-foreground"
      >
        <LoaderCircleIcon className="animate-spin" aria-hidden />
        Searching…
      </span>
    )
  if (status === "failed")
    return (
      <span
        data-slot="command-shortcut"
        className="ml-auto text-xs text-muted-foreground"
      >
        Search failed
      </span>
    )
  return empty ? (
    <span
      data-slot="command-shortcut"
      className="ml-auto text-xs text-muted-foreground"
    >
      No matches
    </span>
  ) : null
}
