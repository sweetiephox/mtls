"use client"

import { cn } from "@/lib/utils"

/**
 * The segmented track: a muted rail with the selected item raised out of it.
 * The track is `h-8` (the height of an input or select next to it), items
 * `h-7`. It scrolls sideways on its own when it can't fit (no scrollbar
 * drawn); focus rings are inset so the scroller never clips them.
 * Shared by Tabs-like view switches (time range, mode), so a panel never
 * ends up with two kinds of tab bar. Section navigation lives in the sidebar.
 *
 * `isolate` keeps the raised item’s z-index from competing with the sticky
 * header’s.
 */
export const SEGMENTED_TRACK =
  "isolate inline-flex h-8 w-fit max-w-full shrink-0 items-center gap-0.5 overflow-x-auto rounded-lg bg-muted p-0.5 text-muted-foreground scrollbar-none"

export const SEGMENTED_ITEM =
  "relative inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 text-sm font-medium whitespace-nowrap transition-colors duration-100 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0"

export const SEGMENTED_SELECTED =
  "bg-background text-foreground dark:bg-input/40"
export const SEGMENTED_IDLE = "hover:text-foreground"

/**
 * A static switch between views of the same data (not navigation). A radio
 * group with a roving tabindex: one Tab stop (the selected item), ←/→ (and
 * ↑/↓) move and select, Home/End jump to the ends. Name it with `label`, or
 * with `labelledBy` when a visible title sits next to it.
 */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  labelledBy,
  className,
}: {
  value: T
  onChange: (value: T) => void
  options: { value: T; label: React.ReactNode; disabled?: boolean }[]
  label: string
  /** Id of a visible title; wins over `label` for the accessible name. */
  labelledBy?: string
  className?: string
}) {
  const enabled = options.filter((o) => !o.disabled)
  const focusable = options.some((o) => o.value === value && !o.disabled)
    ? value
    : enabled[0]?.value

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0
    const at = enabled.findIndex((o) => o.value === value)
    let next: (typeof options)[number] | undefined
    if (step) next = enabled[(at + step + enabled.length) % enabled.length]
    else if (event.key === "Home") next = enabled[0]
    else if (event.key === "End") next = enabled[enabled.length - 1]
    if (!next) return
    event.preventDefault()
    if (next.value !== value) onChange(next.value)
    const track = event.currentTarget
    requestAnimationFrame(() =>
      track
        .querySelector<HTMLElement>(`[data-value="${CSS.escape(next.value)}"]`)
        ?.focus()
    )
  }

  return (
    <div
      role="radiogroup"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      data-slot="segmented"
      onKeyDown={onKeyDown}
      className={cn(SEGMENTED_TRACK, className)}
    >
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            data-value={option.value}
            disabled={option.disabled}
            tabIndex={option.value === focusable ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={cn(
              SEGMENTED_ITEM,
              selected ? SEGMENTED_SELECTED : SEGMENTED_IDLE
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
