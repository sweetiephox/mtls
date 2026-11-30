"use client"

import { useId, useLayoutEffect, useRef, useState } from "react"

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { FadeScroll } from "@/components/kit/capped-list"
import { CopyButton } from "@/components/kit/copy-button"
import { ApiError } from "@/lib/api"
import { cn } from "@/lib/utils"
import { visibleText } from "@/lib/visible-text"
import { waitOutMinimum } from "@/lib/min-duration"

/**
 * Confirmation for destructive or hard-to-undo actions.
 *
 * - The confirm button repeats the verb ("Delete pool"), never "OK".
 * - `typeToConfirm` asks for the resource name (or a bulk phrase) when the
 *   blast radius is large. The match ignores case and spaces at the ends;
 *   a confirm that doesn't match says why instead of doing nothing.
 * - The dialog stays open and busy while `onConfirm` runs. It closes on
 *   success; if `onConfirm` throws, the error is shown inside the dialog and
 *   the operator can retry or cancel. Toast the success in `onConfirm`. A
 *   write that got no answer (ApiError.outcomeUnknown) can't be retried from
 *   the same dialog: it may have been done, so the operator closes and looks.
 * - It never outgrows the screen: the box is bounded to the viewport (a
 *   short landscape phone, a software keyboard), the title, description and
 *   typed confirmation scroll in the middle, and the error and the buttons
 *   stay in sight below them.
 * - On close focus returns to the element that opened it; when that is gone
 *   (a BulkBar that unmounted on success), to `returnFocus()` (the table:
 *   `tableHome`), never to <body>.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  action,
  typeToConfirm,
  destructive = true,
  onConfirm,
  className,
  initialFocus,
  returnFocus,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: React.ReactNode
  /** The button label: "Delete pool", "Regenerate token". */
  action: string
  typeToConfirm?: string
  destructive?: boolean
  onConfirm: () => Promise<void> | void
  /** On the dialog box, e.g. `data-[size=default]:sm:max-w-md` for a confirm that lists changes. */
  className?: string
  /** First focus when the description holds the field to fill (Link baseline's input). */
  initialFocus?: React.RefObject<HTMLElement | null>
  /** Where focus goes on close when the opener is gone or disabled. */
  returnFocus?: () => HTMLElement | null | undefined
}) {
  const inputId = useId()
  // First focus: the type-to-confirm box, else Cancel for a destructive
  // confirm (Enter must not destroy), else the confirm button. Never a
  // button that happens to sit in the description.
  const inputRef = useRef<HTMLInputElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const firstFocus =
    initialFocus ??
    (typeToConfirm !== undefined
      ? inputRef
      : destructive
        ? cancelRef
        : confirmRef)
  // What the dialog says is frozen while it closes: a caller that resets
  // its state on confirm ("Add 0 ! lines?") must not flash through the
  // close animation. It follows the props whenever the dialog is open.
  const [shown, setShown] = useState({
    title,
    description,
    action,
    typeToConfirm,
  })
  if (
    open &&
    (shown.title !== title ||
      shown.description !== description ||
      shown.action !== action ||
      shown.typeToConfirm !== typeToConfirm)
  )
    setShown({ title, description, action, typeToConfirm })
  const [busy, setBusy] = useState(false)
  const [typed, setTyped] = useState("")
  const [error, setError] = useState<string | null>(null)
  // the last try's outcome is unknown (ApiError.outcomeUnknown): confirm stays off
  // until the dialog is closed and opened again, after a look at the current state
  const [stuck, setStuck] = useState(false)
  // Shown once a confirm was refused, or the text is as long as the phrase.
  const [refused, setRefused] = useState(false)
  const blocked =
    typeToConfirm !== undefined && !confirmPhraseMatches(typed, typeToConfirm)
  const mismatch =
    blocked &&
    (refused ||
      typed.trim().length >= (shown.typeToConfirm ?? "").trim().length)

  // The opener, read before the dialog takes focus (its focus move waits
  // a frame): Base UI returns focus there, unless it is gone.
  const opener = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (!open) return
    const active = document.activeElement
    opener.current = active instanceof HTMLElement ? active : null
  }, [open])
  const finalFocus = () => {
    const el = opener.current
    const usable =
      el &&
      el.isConnected &&
      el !== document.body &&
      !el.matches(":disabled") &&
      el.getClientRects().length > 0
    if (usable) return el
    const fallback = returnFocus?.()
    if (!fallback) return true
    // Focused here, not returned: Base UI would move to its first tabbable
    // child (a header checkbox) instead of the element itself.
    setTimeout(() => fallback.focus(), 0)
    return false
  }

  async function confirm(event?: React.FormEvent) {
    event?.preventDefault()
    // The dialog is portaled out of the DOM, but React passes events up the
    // component tree: rendered inside a <form> (an editor's leave guard), this
    // submit would also submit that form, saving what "Discard" throws away.
    event?.stopPropagation()
    if (busy || stuck) return
    if (blocked) {
      setRefused(true)
      inputRef.current?.focus()
      return
    }
    setBusy(true)
    setError(null)
    const started = Date.now()
    try {
      const result = onConfirm()
      // The spinner plays at least its minimum before the dialog closes or
      // shows the error (lib/min-duration.ts); an instant action has none.
      if (result instanceof Promise) {
        try {
          await result
        } finally {
          await waitOutMinimum(started)
        }
      }
      onOpenChange(false)
      setTyped("")
    } catch (caught) {
      // A write that got no answer may have been done: no blind retry from here
      if (caught instanceof ApiError && caught.outcomeUnknown) setStuck(true)
      setError(
        caught instanceof Error && caught.message
          ? visibleText(caught.message)
          : "That didn’t work. Try again."
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return
        if (!next) {
          setTyped("")
          setError(null)
          setRefused(false)
          setStuck(false)
        }
        onOpenChange(next)
      }}
    >
      <AlertDialogContent
        initialFocus={firstFocus}
        finalFocus={finalFocus}
        // A column: the middle scrolls, the error and the buttons don't.
        className={cn("flex flex-col overflow-hidden", className)}
      >
        {/* A form, so Enter in the type-to-confirm box confirms. */}
        <form onSubmit={confirm} className="contents">
          {/* The middle: everything above the error and the buttons. It
              shrinks and scrolls when the screen is short (min-h-0); the
              negative margin gives focus rings the box's padding. */}
          <div
            data-slot="confirm-body"
            className="-mx-4 -mt-4 grid min-h-0 shrink gap-4 overflow-y-auto p-4 pb-0"
          >
            {/* Left-aligned at every width (the list under it is), and the
              description scrolls inside a bounded area, so a long list of
              changes never pushes Cancel / the action off a short screen. */}
            <AlertDialogHeader
              data-badge-size="regular"
              className="min-w-0 place-items-start text-left"
            >
              <AlertDialogTitle>{shown.title}</AlertDialogTitle>
              <FadeScroll className="max-h-[50dvh] w-full" label="Details">
                <AlertDialogDescription render={<div />}>
                  {shown.description}
                </AlertDialogDescription>
              </FadeScroll>
            </AlertDialogHeader>
            {shown.typeToConfirm !== undefined ? (
              // The label on its own line, the name as a mono block that
              // breaks anywhere: a 60-character name never wraps mid-sentence.
              <div className="grid min-w-0 gap-1.5">
                <Label htmlFor={inputId} className="font-normal">
                  Type this to confirm:
                </Label>
                {/* The phrase reads like the field under it: the input's font
                  size and padding, a copy button at its end, and a clear
                  gap before the input, so "what to type" and "where" never
                  blur into one block. */}
                <div className="mb-1.5 flex min-h-8 items-center gap-1 rounded-lg bg-muted pr-1 pl-2.5">
                  <code
                    id={`${inputId}-name`}
                    // Typed back character for character: never machine-translated.
                    translate="no"
                    className="min-w-0 flex-1 py-1 font-mono text-base break-all select-all md:text-sm"
                  >
                    {shown.typeToConfirm}
                  </code>
                  <CopyButton
                    value={shown.typeToConfirm}
                    label="the text to type"
                    size="icon-xs"
                  />
                </div>
                <Input
                  ref={inputRef}
                  id={inputId}
                  aria-describedby={`${inputId}-name${mismatch ? ` ${inputId}-why` : ""}`}
                  aria-invalid={mismatch || undefined}
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono"
                  value={typed}
                  onChange={(event) => {
                    setTyped(event.target.value)
                    setRefused(false)
                  }}
                />
                {/* Polite: it updates while typing. */}
                <p
                  id={`${inputId}-why`}
                  aria-live="polite"
                  className="min-h-4 text-xs text-danger-fg"
                >
                  {mismatch
                    ? "That doesn’t match the text above yet. Capitals and spaces at the ends don’t matter."
                    : ""}
                </p>
              </div>
            ) : null}
          </div>
          {error ? (
            <p
              role="alert"
              className="max-h-24 shrink-0 overflow-y-auto rounded-lg border border-destructive/25 bg-danger-bg px-3 py-2 text-sm text-danger-fg"
            >
              {error}
            </p>
          ) : null}
          {/* 40px buttons on touch screens, like the FormBar's (§7). */}
          <AlertDialogFooter className="shrink-0 pointer-coarse:*:h-10 pointer-coarse:*:px-4">
            <AlertDialogCancel ref={cancelRef} disabled={busy}>
              Cancel
            </AlertDialogCancel>
            <Button
              ref={confirmRef}
              type="submit"
              variant={destructive ? "destructive" : "default"}
              // aria-disabled, not disabled: the button keeps focus while
              // it runs, and a click on a mismatch says why (`refused`).
              aria-disabled={busy || blocked || stuck || undefined}
              aria-busy={busy || undefined}
            >
              {busy ? <Spinner aria-hidden /> : null}
              {shown.action}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Type-to-confirm matching: spaces at the ends and capitals don't count. */
export function confirmPhraseMatches(typed: string, phrase: string): boolean {
  return typed.trim().toLowerCase() === phrase.trim().toLowerCase()
}
