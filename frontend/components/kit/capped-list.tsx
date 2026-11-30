"use client"

import { useLayoutEffect, useRef, useState } from "react"
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { num } from "@/lib/format"
import { cn } from "@/lib/utils"

/*
 * Scale rules (DESIGN.md §5 Scale): no list or panel grows unbounded.
 * Pick one per list:
 *   - a server-paged table: `ListTable` + `Pager`;
 *   - a short list on a detail page or card: `CappedList` (first `cap`
 *     rows, then an outline "Show all N <noun>" Button);
 *   - a list inside a fixed frame (popover, aside, sheet, card body):
 *     `FadeScroll` (bounded height, edge fades while more is hidden).
 */

/**
 * The first `cap` items, then "Show all N <noun>" (never for one hidden
 * item: with cap+1 items all show). The button toggles to "Show fewer".
 *
 *   const capped = useCapped(rows, 10)
 *   capped.shown.map(…); <ShowAllButton capped={capped} noun="fires" />
 */
export function useCapped<T>(items: readonly T[], cap: number) {
  const [expanded, setExpanded] = useState(false)
  const folds = items.length > cap + 1
  const shown = folds && !expanded ? items.slice(0, cap) : items
  return {
    shown,
    total: items.length,
    hidden: items.length - shown.length,
    folds,
    expanded,
    toggle: () => setExpanded((v) => !v),
  }
}

export type Capped = ReturnType<typeof useCapped>

/** The "Show all N <noun>" / "Show fewer" Button for `useCapped`. */
export function ShowAllButton({
  capped,
  noun,
  controls,
  className,
}: {
  capped: Pick<Capped, "folds" | "expanded" | "total" | "toggle">
  noun: string
  /** The id of the list it expands. */
  controls?: string
  className?: string
}) {
  if (!capped.folds) return null
  return (
    <Button
      variant="outline"
      size="sm"
      aria-expanded={capped.expanded}
      aria-controls={controls}
      onClick={capped.toggle}
      className={cn("w-fit", className)}
    >
      {capped.expanded ? (
        <ChevronUpIcon data-icon="inline-start" aria-hidden />
      ) : (
        <ChevronDownIcon data-icon="inline-start" aria-hidden />
      )}
      {capped.expanded ? "Show fewer" : `Show all ${num(capped.total)} ${noun}`}
    </Button>
  )
}

/**
 * A list capped at `cap` rows with a "Show all N" Button under it.
 *
 *   <CappedList items={fires} cap={10} noun="fires" getKey={(f) => f.id}
 *     className="divide-y surface" renderItem={(f) => <FireRow fire={f} />} />
 */
export function CappedList<T>({
  items,
  cap = 10,
  noun,
  getKey,
  renderItem,
  id,
  className,
  itemClassName,
  "aria-label": ariaLabel,
}: {
  items: readonly T[]
  cap?: number
  noun: string
  getKey: (item: T, index: number) => React.Key
  renderItem: (item: T, index: number) => React.ReactNode
  id?: string
  /** On the `<ul>`. */
  className?: string
  /** On each `<li>`. */
  itemClassName?: string
  "aria-label"?: string
}) {
  const capped = useCapped(items, cap)
  return (
    <div className="grid min-w-0 gap-2">
      <ul id={id} aria-label={ariaLabel} className={cn("min-w-0", className)}>
        {capped.shown.map((item, i) => (
          <li key={getKey(item, i)} className={itemClassName}>
            {renderItem(item, i)}
          </li>
        ))}
      </ul>
      <ShowAllButton capped={capped} noun={noun} controls={id} />
    </div>
  )
}

/**
 * A bounded scroll area (give it a `max-h-*`): it scrolls inside, and fades
 * the edge where more is hidden (bottom, top, or both), so a cut-off list
 * reads as "more". Focusable and named, so keyboard users can scroll it.
 *
 * It never swallows the wheel (DESIGN.md › One scroller per
 * band): no `overscroll-behavior` on the page, so a box that doesn't overflow
 * (its `max-h` not reached) passes the wheel to the page, and one that does
 * hands it on at either end. `contain` (popovers and sheets only) stops the
 * page behind from scrolling, and only while the box really overflows:
 * `overscroll-behavior: contain` on a box with nothing to scroll blocks the
 * page in Gecko and Chromium alike.
 */
export function FadeScroll({
  className,
  label,
  contain = false,
  children,
}: {
  /** Must include a `max-h-*` (or a fixed height). */
  className?: string
  /** Names the scroll region for screen readers. */
  label?: string
  /** Inside a portalled popover only: always keep the wheel in (never on a page box). */
  contain?: boolean
  children: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [fade, setFade] = useState<"none" | "top" | "bottom" | "both">("none")
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      const more = el.scrollHeight - el.clientHeight > 1
      const top = more && el.scrollTop > 1
      const bottom =
        more && el.scrollTop + el.clientHeight < el.scrollHeight - 1
      setFade(top && bottom ? "both" : top ? "top" : bottom ? "bottom" : "none")
    }
    update()
    el.addEventListener("scroll", update, { passive: true })
    if (typeof ResizeObserver === "undefined")
      return () => el.removeEventListener("scroll", update)
    const observer = new ResizeObserver(update)
    const watch = () => {
      observer.disconnect()
      observer.observe(el)
      for (const child of Array.from(el.children)) observer.observe(child)
    }
    watch()
    // Content swapped (a skeleton for the list): watch the new children.
    const mutations =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            watch()
            update()
          })
    mutations?.observe(el, { childList: true })
    return () => {
      el.removeEventListener("scroll", update)
      observer.disconnect()
      mutations?.disconnect()
    }
  }, [])
  const scrolls = fade !== "none"
  return (
    <div
      ref={ref}
      data-fade={fade}
      data-slot="fade-scroll"
      role={scrolls ? "region" : undefined}
      aria-label={scrolls ? label : undefined}
      tabIndex={scrolls ? 0 : undefined}
      className={cn(
        "min-h-0 overflow-y-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        // Deterministic (it must not flicker as the data arrives):
        // `contain` is only for portalled popovers, where the wheel has no
        // page to chain to anyway, so it always applies there.
        // In a popup the fade alone says "more below": no scrollbar, which a
        // Mac's overlay scrollbars would otherwise flash as the popup opens.
        // Wheel, trackpad and keys still scroll it.
        contain && "scrollbar-none overscroll-contain",
        fade === "bottom" && "scroll-fade-y",
        fade === "top" && "scroll-fade-top",
        fade === "both" && "scroll-fade-both",
        className
      )}
    >
      {children}
    </div>
  )
}
