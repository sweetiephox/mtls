"use client"

import {
  Children,
  createContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react"
import { ListFilterIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import {
  isBareKey,
  isTypingTarget,
  SLASH_INPUT,
  slashSearchTarget,
} from "@/lib/shortcuts"
import { cn } from "@/lib/utils"

/**
 * True inside the phone filter sheet. MultiSelect closes on each pick
 * there: its list would otherwise cover the sheet's Clear / Done (a short
 * sheet flips it upwards over them).
 */
export const FilterSheetContext = createContext(false)

/**
 * A list's filter row. `primary` (the status chips) always shows; `children`
 * (selects, search, time) sit in one wrapping row from md up, and below md
 * collapse into a "Filters (n)" button that opens them in a bottom Sheet.
 * A bar with a single field (just a search) keeps it inline at every width,
 * full width on phones: no sheet for one field.
 * "Clear filters" always ends the field row (and sits next to the phone
 * "Filters" button), disabled while nothing is set: setting the first
 * filter never wraps the row or moves the table below.
 * "Filters (n)" counts only the filters in the sheet (`fieldsActive`), not
 * the chips beside it. In the sheet, Clear and Done sit above the fields, so
 * a select's list opening downwards never covers them.
 * On a phone, `/` opens the sheet at its SearchInput when the page has no
 * search box on screen (lib/shortcuts › `slashSearchTarget`).
 *
 *   <FilterBar active={count} onClear={clear}
 *     primary={<FilterChips … />}>
 *     <FilterField id="state" label="State"><MultiSelect … /></FilterField>
 *     <FilterField id="name" label="Name"><SearchInput … /></FilterField>
 *   </FilterBar>
 */
export function FilterBar({
  primary,
  children,
  active = 0,
  fieldsActive = active,
  onClear,
  className,
}: {
  primary?: React.ReactNode
  children?: React.ReactNode
  /** How many filters are set (for the mobile button and Clear). */
  active?: number
  /** How many of the `children` fields are set: the phone "Filters (n)".
   *  Defaults to `active`; pass it when `primary` holds a filter too. */
  fieldsActive?: number
  onClear?: () => void
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const fields = useRef<HTMLDivElement>(null)
  // Opened by `/`: focus goes to the sheet's search box, not its title.
  const bySlash = useRef(false)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.isComposing || !isBareKey(event, "/")) return
      if (event.defaultPrevented || isTypingTarget(document.activeElement))
        return
      if (!opener.current || slashSearchTarget() !== opener.current) return
      event.preventDefault()
      bySlash.current = true
      setOpen(true)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  const single = Children.toArray(children).length === 1
  const clear = (className?: string) =>
    onClear ? (
      // One control height per row (DESIGN.md §6): h-8 like the selects,
      // search and segmented track beside it.
      <Button
        variant="outline"
        onClick={(e) => {
          // Clear disables itself: hand focus to the first filter control
          // instead of dropping it to <body> (keyboard users keep their
          // place). setTimeout, not rAF: rAF does not fire in a background
          // tab.
          const bar = e.currentTarget.closest("[data-slot=filter-bar]")
          // The phone sheet is a portal, outside the bar, and its Clear
          // unmounts itself: there the sheet's title keeps the focus.
          const sheet = e.currentTarget.closest("[data-slot=sheet-content]")
          onClear()
          setTimeout(() => {
            const first = bar?.querySelector<HTMLElement>(
              "[data-slot=filter-row] :is(input, button, [tabindex='0']):not(:disabled), [data-slot=filter-primary] :is(input, button):not(:disabled)"
            )
            const target =
              first ??
              sheet?.querySelector<HTMLElement>("[data-slot=sheet-title]")
            target?.focus()
          }, 0)
        }}
        // Always there, disabled while nothing is set: its
        // slot never appears or disappears, so setting the first filter
        // never wraps the row and moves the table, and a kept line is never
        // an empty one.
        disabled={active === 0}
        className={className}
      >
        Clear filters
      </Button>
    ) : null

  return (
    <div data-slot="filter-bar" className={cn("grid min-w-0 gap-3", className)}>
      {primary ? (
        // Phones: every chip group wraps onto as many lines as it needs (no
        // sideways strip that looks like clipped content). Segmented tracks
        // keep their own track.
        <div className="min-w-0" data-slot="filter-primary">
          <div
            className={cn(
              "min-w-0",
              "max-sm:[&>*:not([role=group]):not([data-slot=segmented])]:flex-col max-sm:[&>*:not([role=group]):not([data-slot=segmented])]:flex-nowrap max-sm:[&>*:not([role=group]):not([data-slot=segmented])]:items-start max-sm:[&>*:not([role=group]):not([data-slot=segmented])]:gap-2",
              "max-sm:[&_[role=group]:not([data-slot=segmented])]:flex-wrap"
            )}
          >
            {primary}
          </div>
        </div>
      ) : null}
      {children ? (
        <>
          {/* From md (or always, with one field): one wrapping row. Every
              control is h-8 and the row is bottom-aligned, so labels share a
              top and controls a baseline; a field's hint hangs below without
              moving it. */}
          {open ? null : (
            <div
              data-slot="filter-row"
              className={cn(
                "flex flex-wrap items-end gap-x-4 gap-y-3 has-[[data-filter-hint]]:gap-y-8 has-[[data-filter-hint]]:pb-5",
                single
                  ? "max-md:[&_[data-slot=search-input]]:w-full max-md:[&_[data-slot=select-trigger]]:w-full max-md:[&>*:first-child]:flex-1"
                  : "max-md:hidden"
              )}
            >
              {children}
              {/* Always last in the row, disabled while nothing is set. */}
              {onClear ? (
                <div className="flex h-8 items-center">{clear()}</div>
              ) : null}
            </div>
          )}
          {/* Below md: a "Filters (n)" button and a bottom sheet. CSS picks
              the branch, so the first paint is already right. */}
          {single ? null : (
            <div className="flex items-center gap-2 md:hidden">
              <Button
                ref={opener}
                variant="outline"
                // `/` opens the sheet here when its fields hold the search.
                data-filter-opener=""
                onClick={() => setOpen(true)}
              >
                <ListFilterIcon data-icon="inline-start" aria-hidden />
                Filters{fieldsActive > 0 ? ` (${fieldsActive})` : ""}
              </Button>
              {clear()}
            </div>
          )}
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetContent
              side="bottom"
              initialFocus={() => {
                const search = bySlash.current
                  ? fields.current?.querySelector<HTMLElement>(SLASH_INPUT)
                  : null
                bySlash.current = false
                return search ?? title.current
              }}
              className="max-h-[85dvh] overflow-y-auto"
            >
              <SheetHeader>
                <SheetTitle ref={title} tabIndex={-1} className="outline-none">
                  Filters
                </SheetTitle>
                <SheetDescription>
                  Changes apply as you make them.
                </SheetDescription>
              </SheetHeader>
              {/* Above the fields: a select's list opens downwards and would
                  cover a footer (and the keyboard pushes it off screen). */}
              <SheetFooter className="mt-0 flex-row pt-0">
                {active > 0 ? clear("flex-1") : null}
                {/* Outline: it only closes the sheet (filters apply as they
                    change); amber is for a screen's main action. */}
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={() => setOpen(false)}
                >
                  Done
                </Button>
              </SheetFooter>
              {/* Every control full width, segmented items share it. */}
              <div
                ref={fields}
                className="grid gap-4 px-4 pb-4 [&_[data-slot=search-input]]:w-full [&_[data-slot=segmented]]:w-full [&_[data-slot=segmented]>button]:flex-1 [&_[data-slot=select-trigger]]:w-full"
              >
                <FilterSheetContext value={true}>{children}</FilterSheetContext>
              </div>
            </SheetContent>
          </Sheet>
        </>
      ) : null}
    </div>
  )
}

/**
 * A labelled filter control. The label has id `${id}-label`: point a Select
 * or Combobox trigger's `aria-labelledby` at it (kit rule), or give an Input
 * `id={id}`.
 */
export function FilterField({
  id,
  label,
  hint,
  children,
  className,
}: {
  id: string
  label: string
  /** One muted line under the control. It hangs below the row (the bar
   *  reserves the space) so the controls stay on one line. */
  hint?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn("relative grid min-w-0 gap-1", className)}>
      <FilterLabel id={`${id}-label`} htmlFor={id}>
        {label}
      </FilterLabel>
      {children}
      {hint ? (
        <p
          id={`${id}-hint`}
          data-filter-hint=""
          className="text-xs text-muted-foreground md:absolute md:inset-x-0 md:top-full md:mt-1 md:truncate"
        >
          {hint}
        </p>
      ) : null}
    </div>
  )
}

/** The label line of a filter field (`text-xs`, one 16px line). */
export function FilterLabel({
  id,
  htmlFor,
  children,
}: {
  id?: string
  htmlFor?: string
  children: React.ReactNode
}) {
  return htmlFor ? (
    <label
      id={id}
      htmlFor={htmlFor}
      className="h-4 truncate text-xs leading-4 text-muted-foreground"
    >
      {children}
    </label>
  ) : (
    <span
      id={id}
      className="h-4 truncate text-xs leading-4 text-muted-foreground"
    >
      {children}
    </span>
  )
}

/**
 * A yes/no filter ("Has errors") as a field: FilterLabel above an
 * `h-8` bordered checkbox box, so it lines up with the selects beside it and
 * goes full width in the phone sheet like every other field.
 */
export function FilterToggle({
  id,
  label,
  children,
  checked,
  onCheckedChange,
  className,
}: {
  id?: string
  /** The field label above the box. */
  label: string
  /** The words next to the checkbox. */
  children: React.ReactNode
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  className?: string
}) {
  const auto = useId()
  const box = id ?? `${auto}-toggle`
  return (
    <div className={cn("grid min-w-0 gap-1", className)}>
      <FilterLabel id={`${box}-label`}>{label}</FilterLabel>
      <label
        htmlFor={box}
        className="flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-input px-2.5 text-sm transition-colors hover:bg-muted has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50 dark:bg-input/30 dark:hover:bg-input/50"
      >
        <Checkbox
          id={box}
          aria-labelledby={`${box}-label ${box}-text`}
          checked={checked}
          onCheckedChange={(value) => onCheckedChange(value === true)}
        />
        <span
          id={`${box}-text`}
          className="inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          {children}
        </span>
      </label>
    </div>
  )
}
