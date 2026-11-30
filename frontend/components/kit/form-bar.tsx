"use client"

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { CircleAlertIcon } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * Collision padding for a popover opened above the sticky save bar: its
 * bottom edge stops at the bar's top (plus 8px), so a calendar flips or
 * shifts up instead of covering the bar's status. Measured when `open`
 * turns true; 8px all round when there is no bar.
 */
export function formBarPadding(): {
  top: number
  right: number
  bottom: number
  left: number
} {
  const bar =
    typeof document === "undefined"
      ? null
      : document.querySelector<HTMLElement>("[data-slot=form-bar]")
  const height = bar ? bar.getBoundingClientRect().height : 0
  return { top: 8, right: 8, bottom: height + 8, left: 8 }
}

/**
 * Focus rule (DESIGN.md §12): an action that removes or disables its own
 * trigger (Save, Discard, a 422 with nothing to point at) moves focus
 * somewhere defined. In an editor that is the first invalid field, else the
 * save bar's status line, which says what just happened. `within` is the
 * form (or any element inside it); without it, the page's first bar.
 */
export function focusFormBarStatus(within?: Element | null) {
  if (typeof document === "undefined") return
  const form = within?.closest("form")
  const scope = form ?? within ?? document
  // A bar in the shell's footer band sits outside its form: found by the
  // form's id (data-form).
  const status =
    scope.querySelector<HTMLElement>("[data-slot=form-bar-status]") ??
    (form?.id
      ? document.querySelector<HTMLElement>(
          `[data-slot=form-bar][data-form="${CSS.escape(form.id)}"] [data-slot=form-bar-status]`
        )
      : null) ??
    document.querySelector<HTMLElement>("[data-slot=form-bar-status]")
  status?.focus({ preventScroll: true })
}

/** ⌘S / Ctrl+S, no other modifier. */
function isSaveChord(event: KeyboardEvent) {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "s"
  )
}

/** A bar's form: its ancestor, or (in the shell's footer band) by id. */
function formOf(bar: HTMLElement): HTMLFormElement | null {
  const id = bar.dataset.form
  const byId = id ? document.getElementById(id) : null
  return bar.closest("form") ?? (byId instanceof HTMLFormElement ? byId : null)
}

/**
 * The bar ⌘S acts on: the one whose form holds the focus (or which holds it
 * itself), else the only visible bar on the page (a docs page with several
 * examples: none).
 */
function targetBar(from: EventTarget | null): HTMLElement | null {
  const bars = Array.from(
    document.querySelectorAll<HTMLElement>("[data-slot=form-bar]")
  )
  const el = from instanceof Element ? from : null
  const own = bars.find(
    (bar) => el && (bar.contains(el) || formOf(bar)?.contains(el))
  )
  if (own) return own
  const visible = bars.filter((bar) => bar.getClientRects().length > 0)
  return visible.length === 1 ? visible[0] : null
}

/**
 * The editors' save bar (DESIGN.md §7): in the shell's footer band, under
 * the scrolling page (AppShell's `#shell-foot`), so the primary action and
 * the reason it is disabled stay in view, the page bounces under it and its
 * scrollbar ends above it. Its buttons still belong to the form (`form`
 * attribute), so Enter, ⌘S and clicks submit as usual. Outside an AppShell,
 * or in a docs example frame, it stays where it is, sticky at the bottom. Status left, an optional field, then the buttons (Discard /
 * Cancel outline, then the primary). Always rendered, so nothing jumps when
 * the draft gets dirty. Every editor, create form and settings page ends
 * with it, at every width.
 *
 * - Render it inside the `<form>` (anywhere: it moves to the band).
 * - Phones: the status (often the reason Save is disabled) gets its own
 *   full line above the buttons; it is never ellipsized. Touch screens get
 *   40px buttons.
 * - `errors`: what the server said that no field can show (the `other`
 *   of `fieldErrors(error, fields)`), one line each, above the row.
 * - The status line is focusable from code (`focusFormBarStatus`).
 * - ⌘S / Ctrl+S presses the bar's submit button (`type="submit"`, inside
 *   the bar's `<form>`) when it is enabled; never inside a code editor or
 *   a dialog. The browser's "Save page" never opens while a bar is shown.
 * - `contentClassName` caps the row to the form's column (`max-w-3xl`), so
 *   Save sits under the fields' right edge; the bar itself spans the page.
 */
export function FormBar({
  status,
  errors,
  extra,
  children,
  className,
  contentClassName,
}: {
  status: React.ReactNode
  /** Server messages no field shows, one line each. */
  errors?: readonly string[]
  extra?: React.ReactNode
  children: React.ReactNode
  className?: string
  contentClassName?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  // Where the bar is rendered from: inside its form.
  const anchor = useRef<HTMLSpanElement>(null)
  const fallbackId = useId()
  const [band, setBand] = useState<HTMLElement | null>(null)
  const [formId, setFormId] = useState<string | undefined>()

  // Move to the shell's footer band once mounted (before paint, so the
  // server's in-place bar is replaced without a visible jump).
  useLayoutEffect(() => {
    const at = anchor.current
    const slot = document.getElementById("shell-foot")
    const form = at?.closest("form")
    if (!at || !slot || !form || at.closest("[data-slot=example]")) return
    if (!form.id) form.id = `form-${fallbackId.replace(/[^\w-]/g, "")}`
    setFormId(form.id)
    setBand(slot)
  }, [fallbackId])

  // Out of its form, every button in the bar is tied back to it.
  useLayoutEffect(() => {
    if (!formId) return
    for (const button of ref.current?.querySelectorAll("button") ?? [])
      button.setAttribute("form", formId)
  })

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isSaveChord(event) || event.defaultPrevented) return
      const target = event.target instanceof Element ? event.target : null
      // The code editor keeps its own keys; a dialog is a different task.
      if (target?.closest(".cm-editor,[role=dialog],[role=alertdialog]")) return
      const bar = targetBar(target)
      // Several bars listen; only the target's own one acts.
      if (!bar || bar !== ref.current) {
        if (!bar) event.preventDefault()
        return
      }
      event.preventDefault()
      const submit = bar.querySelector<HTMLButtonElement>("button[type=submit]")
      const form = formOf(bar)
      if (
        !submit ||
        !form ||
        submit.disabled ||
        submit.getAttribute("aria-disabled") === "true"
      ) {
        // Nothing to save: say why (the status line).
        focusFormBarStatus(bar)
        return
      }
      form.requestSubmit(submit)
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [])

  const bar = (
    <div
      ref={ref}
      data-slot="form-bar"
      data-form={band ? formId : undefined}
      // Off-row badges (the "v2 draft" tag next to the status) are regular.
      data-badge-size="regular"
      className={cn(
        "flex min-h-(--shell-foot-h) flex-col justify-center border-t border-shell-line bg-background py-3",
        band
          ? "px-4 sm:px-6 lg:px-8"
          : "sticky bottom-0 z-10 -mx-4 px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8",
        className
      )}
    >
      {/* In the band: the page column's width, so Save lines up with it. */}
      <div className={cn(band && "mx-auto w-full max-w-[96rem]")}>
        <div className={cn("grid gap-2", contentClassName)}>
          {errors?.length ? (
            <ul role="alert" className="grid gap-1 text-xs text-danger-fg">
              {errors.map((line) => (
                <li key={line} className="flex items-start gap-1.5">
                  <CircleAlertIcon
                    aria-hidden
                    className="mt-px size-3.5 shrink-0"
                  />
                  <span className="min-w-0 break-words">{line}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 max-sm:gap-x-3">
            <p
              data-slot="form-bar-status"
              tabIndex={-1}
              className="min-w-0 rounded-sm text-xs text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 max-sm:basis-full sm:flex-[1_1_14rem]"
              aria-live="polite"
            >
              {status}
            </p>
            {extra}
            <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 pointer-coarse:*:data-[slot=button]:h-10 pointer-coarse:*:data-[slot=button]:px-4">
              {children}
            </div>
          </div>
        </div>
      </div>
    </div>
  )

  return (
    <>
      <span ref={anchor} hidden />
      {band ? createPortal(bar, band) : bar}
    </>
  )
}
