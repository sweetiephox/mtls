"use client"

import { useId, useState } from "react"
import Link from "next/link"

import { cn } from "@/lib/utils"

/**
 * A next/link that prefetches on intent (hover, keyboard focus, a touch)
 * instead of on sight. Next prefetches every link that scrolls into view and
 * does it again after each `router.refresh()`, so a polled page full of row
 * links refetched every route it links to on every poll. RowLink and
 * EntityChip use it; use it for any link a refreshing page renders many of.
 * (Next's own pattern: `prefetch={false}` until intent, then the default.)
 */
export function IntentLink({
  onMouseEnter,
  onFocus,
  onTouchStart,
  ...props
}: Omit<React.ComponentProps<typeof Link>, "prefetch">) {
  const [intent, setIntent] = useState(false)
  return (
    <Link
      {...props}
      prefetch={intent ? null : false}
      onMouseEnter={(event) => {
        setIntent(true)
        onMouseEnter?.(event)
      }}
      onFocus={(event) => {
        setIntent(true)
        onFocus?.(event)
      }}
      onTouchStart={(event) => {
        setIntent(true)
        onTouchStart?.(event)
      }}
    />
  )
}

/**
 * A row that opens something is clickable as a whole (DESIGN.md › Rows that
 * open). No chevron, no arrow: the row gets `row-host` (kit.css: hover
 * background, pointer, `position: relative`) and one `RowLink` inside, a real
 * link stretched over the whole row. Because it is a real <a>:
 *
 * - Tab focuses the row (one stop per row), the focus ring (2px, full
 *   `ring` colour, like Segmented's inset ring) is drawn inside the row, Enter opens it, ↑/↓ move to the previous/next row;
 * - ⌘/Ctrl-click, middle-click, "Open in new tab" and the URL preview all
 *   work as on any link;
 * - its accessible name is `label` ("Open ams-edge-01").
 *
 * Chips, buttons and inputs inside the row sit above the link (`row-host`
 * lifts them), so they keep their own click and their own focus. Put the
 * RowLink in a cell that is always visible (ListTable and DataTable do this
 * for you) and before the row's other controls, so Tab reaches the row first.
 *
 *   <TableRow className="row-host">
 *     <TableCell><RowLink href={href.crawler(c.name)} label={`Open ${c.name}`} />…</TableCell>
 *     …
 *   </TableRow>
 *
 *   <li className="row-host …"><RowLink href=… label=… />…</li>
 *
 * Rows that open nothing get neither: no hover, no pointer, so a clickable
 * row is recognisable.
 *
 * It prefetches its route on hover or focus, not on sight (IntentLink): a
 * polled list doesn't refetch every row's page on every poll.
 */
export function RowLink({
  href: target,
  label,
  description,
  className,
}: {
  href: string
  /** The accessible name: "Open <thing>". Short: it is read at every Tab stop. */
  label: string
  /**
   * Read after the name (`aria-describedby`), once, after a pause: the
   * sentences that would make the name long. The text sits in a `hidden`
   * span, so it is not read again when browsing the row's cells.
   */
  description?: string | null
  /** E.g. `z-20` to cover a sticky cell. */
  className?: string
}) {
  const id = useId()
  return (
    <>
      <IntentLink
        href={target}
        aria-label={label}
        aria-describedby={description ? id : undefined}
        data-row-link=""
        onKeyDown={onRowLinkKey}
        className={cn(
          "absolute inset-0 rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          className
        )}
      />
      {description ? (
        <span id={id} hidden>
          {description}
        </span>
      ) : null}
    </>
  )
}

/** The host of a row link: the nearest `row-host` ancestor. */
function hostOf(el: Element) {
  return el.closest(".row-host")
}

function onRowLinkKey(event: React.KeyboardEvent<HTMLAnchorElement>) {
  const link = event.currentTarget
  if (
    event.key === "Enter" &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  ) {
    // Same as the browser's own Enter-on-a-link, made explicit so it
    // behaves identically everywhere (and in tests). Modified Enter keeps
    // the browser's new-tab/new-window handling.
    event.preventDefault()
    link.click()
    return
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
  const host = hostOf(link)
  const list = host?.parentElement
  if (!host || !list) return
  const hosts = Array.from(list.children).filter((el) =>
    el.classList.contains("row-host")
  )
  const next = hosts[hosts.indexOf(host) + (event.key === "ArrowDown" ? 1 : -1)]
  const nextLink = next?.querySelector<HTMLElement>("[data-row-link]")
  if (!nextLink) return
  event.preventDefault()
  nextLink.focus()
}
