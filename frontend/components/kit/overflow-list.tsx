"use client"

import {
  Children,
  isValidElement,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

import { FadeScroll } from "@/components/kit/capped-list"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { num } from "@/lib/format"
import { cn } from "@/lib/utils"

/** Gap between items (`gap-1`), in px. */
const GAP = 4
/**
 * Below this a squeezed first chip says nothing ("Stre…"): the cell shows one
 * summary button ("50 tags") instead.
 */
const MIN_SQUEEZE = 96
/** The measuring copy holds at most this many items per line (DOM size at 100+). */
const PROBE_PER_LINE = 16

/**
 * THE chip / badge list (DESIGN.md §7 Lists): items wrap to at most
 * `lines` lines (default 2), then one outline `xs` "+N more" button whose
 * popover lists **all** of them (searchable past `searchAt`, default 20).
 * 100 chips never grow a row or a field past two lines.
 *
 * Children are the items (keyed elements; serialisable, so a Server
 * Component can render it). `texts` (same order) feeds the popover search.
 * It measures a hidden copy of the full list, so the visible one never
 * flickers; before hydration it is clipped to `lines` lines (no jump).
 *
 *   <OverflowList noun="tags" texts={tags.map((t) => t.name)}>
 *     {tags.map((t) => (
 *       <Tag key={t.id}>{t.name}</Tag>
 *     ))}
 *   </OverflowList>
 *
 * In a table cell pass `lines={1}` to keep the row one line tall.
 */
export function OverflowList({
  children,
  texts,
  noun = "items",
  lines = 2,
  max,
  searchAt = 20,
  itemHeight = 24,
  empty,
  className,
  "aria-label": ariaLabel,
}: {
  /** The items: one keyed element each. */
  children: React.ReactNode
  /** Each item's text, in order, for the popover search. */
  texts?: readonly string[]
  /** Plural noun for the button's name and the popover title ("tags"). */
  noun?: string
  /** Lines before folding (1 in table cells, 2 elsewhere). */
  lines?: number
  /** A hard cap on visible items as well (never folds just one: with max+1 all show). */
  max?: number
  /** The popover gets a search box past this many items. */
  searchAt?: number
  /** One line's height in px (24: a chip; 20: compact badges). */
  itemHeight?: number
  /** Shown when there are no items. */
  empty?: React.ReactNode
  className?: string
  "aria-label"?: string
}) {
  const items = Children.toArray(children)
  // Re-measure when the items change (their keys, and the texts if given).
  const signature =
    items.map((item) => (isValidElement(item) ? item.key : "")).join("|") +
    (texts ? `#${texts.join("|")}` : "")
  const n = items.length
  const cap = max !== undefined && n > max + 1 ? max : n
  const probed = items.slice(0, Math.min(cap, PROBE_PER_LINE * lines))
  const [fit, setFit] = useState(cap)
  // When even one item plus "+N more" can't share the last line, the first
  // item is squeezed (its chip truncates) instead of hiding every item.
  const [squeeze, setSqueeze] = useState<number | null>(null)
  const [measured, setMeasured] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const probe = useRef<HTMLUListElement>(null)

  useLayoutEffect(() => {
    const host = wrap.current
    const list = probe.current
    if (!host || !list) return
    let lastWidth = -1
    const measure = () => {
      // Sub-pixel widths: measure with rects and keep 1px of slack, or a
      // rounded-down width lets "+N more" wrap onto a line of its own.
      const width = host.getBoundingClientRect().width - 1
      if (Math.abs(width - lastWidth) < 1) return
      lastWidth = width
      const children = Array.from(list.children) as HTMLElement[]
      const button = children[children.length - 1]
      const chips = children.slice(0, -1)
      const w = (el: HTMLElement) => el.getBoundingClientRect().width
      const buttonWidth = w(button)
      const tops: number[] = []
      for (const el of chips)
        if (!tops.includes(el.offsetTop)) tops.push(el.offsetTop)
      tops.sort((a, b) => a - b)
      const lineOf = (el: HTMLElement) => tops.indexOf(el.offsetTop)
      let k = chips.findIndex((el) => lineOf(el) >= lines)
      if (k === -1) k = chips.length
      let next = Math.min(k, cap)
      if (next < n) {
        // Room for "+N more" at the end of the last allowed line.
        const room = (count: number) => {
          if (count === 0) return true
          const last = chips[count - 1]
          // The next item started a new line within the limit: the button
          // can go there instead.
          if (lineOf(last) < lines - 1) return true
          return last.offsetLeft + w(last) + GAP + buttonWidth <= width
        }
        while (next > 0 && !room(next)) next--
      }
      let squeezeTo: number | null = null
      if (next === 0 && n > 0) {
        // Keep the first item and let it shrink so "+N more" fits beside
        // it; when that leaves it unreadable, show one summary button
        // ("50 tags", same popover) instead of a chip reading "Stre…".
        next = 1
        const room = Math.floor(width - GAP - buttonWidth)
        if (n > 1 && w(chips[0]) > room) {
          if (room >= MIN_SQUEEZE) squeezeTo = room
          else next = 0
        }
      }
      setFit(next)
      setSqueeze(squeezeTo)
      setMeasured(true)
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    return () => observer.disconnect()
  }, [signature, lines, cap, n])

  if (!n) return empty ? <>{empty}</> : null
  const rest = n - fit
  // "+N more" shares its line's height: 28px items (filter chips) get `sm`.
  const moreSize = itemHeight >= 28 ? "sm" : "xs"
  const clip = lines * itemHeight + (lines - 1) * GAP
  return (
    <div
      ref={wrap}
      data-slot="overflow-wrap"
      className={cn("relative min-w-0", className)}
    >
      {/* The measuring copy: every item plus the widest button, invisible.
          The zero-height clip keeps it out of any ancestor's scroll size
          (an overflow-hidden card could otherwise be scrolled onto it). */}
      <div
        aria-hidden
        className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
      >
        <ul ref={probe} inert className="flex flex-wrap items-center gap-1">
          {probed.map((item, i) => (
            <li key={i} className="flex min-w-0">
              {item}
            </li>
          ))}
          <li className="flex">
            <MoreButton count={n} size={moreSize} />
          </li>
        </ul>
      </div>
      <ul
        data-slot="overflow-list"
        data-lines={lines}
        aria-label={ariaLabel ?? noun}
        className="flex min-w-0 flex-wrap items-center gap-1"
        style={measured ? undefined : { maxHeight: clip, overflow: "clip" }}
      >
        {items.slice(0, fit).map((item, i) => (
          <li
            key={i}
            className="flex min-w-0"
            style={
              i === 0 && squeeze !== null ? { maxWidth: squeeze } : undefined
            }
          >
            {item}
          </li>
        ))}
        {rest > 0 ? (
          <li className="flex shrink-0">
            <AllPopover
              size={moreSize}
              items={items}
              texts={texts}
              noun={noun}
              rest={rest}
              summary={fit === 0}
              searchAt={searchAt}
            />
          </li>
        ) : null}
      </ul>
    </div>
  )
}

function MoreButton({
  count,
  children,
  ...props
}: { count: number } & React.ComponentProps<typeof Button>) {
  return (
    <Button
      variant="outline"
      size="xs"
      className="shrink-0 tabular-nums"
      {...props}
    >
      {children ?? `+${num(count)} more`}
    </Button>
  )
}

function AllPopover({
  items,
  texts,
  noun,
  rest,
  summary = false,
  searchAt,
  size,
}: {
  size: "xs" | "sm"
  items: React.ReactNode[]
  texts?: readonly string[]
  noun: string
  rest: number
  /** No item fits beside the button: it reads "50 tags" instead of "+50 more". */
  summary?: boolean
  searchAt: number
}) {
  const [query, setQuery] = useState("")
  const id = useId()
  const searchable = !!texts && items.length > searchAt
  const q = query.trim().toLowerCase()
  const shown = items
    .map((item, i) => [item, i] as const)
    .filter(
      ([, i]) => !q || !texts || (texts[i] ?? "").toLowerCase().includes(q)
    )
  return (
    <Popover onOpenChange={(open) => (open ? null : setQuery(""))}>
      <PopoverTrigger
        render={
          <MoreButton
            count={rest}
            size={size}
            aria-label={
              summary
                ? `Show all ${num(items.length)} ${noun}`
                : `Show all ${num(items.length)} ${noun} (${num(rest)} more)`
            }
          >
            {summary ? `${num(items.length)} ${noun}` : undefined}
          </MoreButton>
        }
      />
      <PopoverContent
        align="start"
        // Sized to its chips (a two-chip list is not 24rem wide), capped; a
        // searchable one keeps one width so typing doesn't resize it.
        collisionPadding={16}
        className={cn(
          "max-w-[min(24rem,calc(100vw-2rem))] gap-2 p-3",
          searchable ? "w-[min(24rem,calc(100vw-2rem))]" : "w-fit min-w-56"
        )}
      >
        <p id={`${id}-title`} className="text-xs text-muted-foreground">
          All {num(items.length)} {noun}
        </p>
        {searchable ? (
          <Input
            type="search"
            autoComplete="off"
            spellCheck={false}
            aria-label={`Search ${noun}`}
            placeholder="Part of a name"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-7"
          />
        ) : null}
        <FadeScroll contain className="max-h-72" label={`All ${noun}`}>
          {shown.length ? (
            // One item per row: long names read in full width,
            // no ragged two-per-line wrap.
            <ul
              aria-labelledby={`${id}-title`}
              className="flex flex-col items-start gap-1 p-0.5"
            >
              {shown.map(([item, i]) => (
                <li key={i} className="flex max-w-full min-w-0">
                  {item}
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-2 text-xs text-muted-foreground">
              No {noun} match.
            </p>
          )}
        </FadeScroll>
      </PopoverContent>
    </Popover>
  )
}
