"use client"

import { useEffect, useRef, useState } from "react"
import { SearchIcon, XIcon } from "lucide-react"

import { Input } from "@/components/ui/input"
import { isTypingTarget, slashSearchTarget } from "@/lib/shortcuts"
import { cn } from "@/lib/utils"

/**
 * The list search box: a glob or substring (`acme_*`), debounced, `/` focuses it from anywhere on the page, Esc clears.
 * `/` skips a box that is hidden or disabled (`slashSearchTarget` in lib/shortcuts).
 * Keeps its own text while typing; `value` from the URL resyncs it.
 *
 *   <SearchInput id="name" value={params.name} onChange={(name) => setParams({ name })}
 *     placeholder="Name or glob" aria-describedby="name-hint" />
 */
export function SearchInput({
  id,
  value,
  onChange,
  placeholder = "Search",
  debounceMs = 250,
  slashShortcut = true,
  className,
  ...rest
}: {
  id: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  debounceMs?: number
  /** `/` focuses this input (one per page). */
  slashShortcut?: boolean
  className?: string
  "aria-describedby"?: string
}) {
  const [text, setText] = useState(value)
  const [seen, setSeen] = useState(value)
  const ref = useRef<HTMLInputElement>(null)
  const latest = useRef(onChange)
  useEffect(() => {
    latest.current = onChange
  })

  // The URL changed under us (Clear filters, Back): take its value.
  if (seen !== value) {
    setSeen(value)
    setText(value)
  }

  useEffect(() => {
    if (text === value) return
    const timer = setTimeout(() => latest.current(text), debounceMs)
    return () => clearTimeout(timer)
  }, [text, value, debounceMs])

  useEffect(() => {
    if (!slashShortcut) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey)
        return
      // Not while typing, nor in a menu or dialog (the command palette).
      if (event.defaultPrevented || isTypingTarget(document.activeElement))
        return
      // Only the box `/` belongs to: the first one on screen and enabled. A
      // copy in a hidden row (the desktop filters on a phone) lets the key
      // go on to the filter sheet or the palette.
      if (!ref.current || slashSearchTarget() !== ref.current) return
      event.preventDefault()
      ref.current.focus()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [slashShortcut])

  return (
    <div
      data-slot="search-input"
      className={cn("relative w-full sm:w-64", className)}
    >
      <SearchIcon
        className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        ref={ref}
        id={id}
        type="search"
        value={text}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && text) {
            event.preventDefault()
            setText("")
            latest.current("")
          } else if (event.key === "Enter") {
            latest.current(text)
          }
        }}
        aria-describedby={rest["aria-describedby"]}
        aria-keyshortcuts={slashShortcut ? "/" : undefined}
        // The clear button's room is only reserved while there is text, so
        // the placeholder gets the full width; a hint that still does not
        // fit ends in an ellipsis instead of a clipped glyph.
        className={cn(
          "h-8 pl-8 text-ellipsis [&::-webkit-search-cancel-button]:hidden",
          text ? "pr-8" : "pr-2.5"
        )}
      />
      {text ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setText("")
            latest.current("")
            ref.current?.focus()
          }}
          className="absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <XIcon className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </div>
  )
}
