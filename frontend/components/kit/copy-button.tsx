"use client"

import { useEffect, useRef, useState } from "react"
import { CheckIcon, CopyIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"

/** Copies `value`; the icon turns into a check for 1.6s. */
export function CopyButton({
  value,
  label,
  text,
  size = "icon-sm",
  variant = "ghost",
}: {
  value: string
  /** What is copied, for the accessible name: "Copy {label}". */
  label: string
  /** Visible caption, when two copy buttons sit side by side. */
  text?: string
  size?: React.ComponentProps<typeof Button>["size"]
  variant?: React.ComponentProps<typeof Button>["variant"]
}) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      // No permission or an insecure context: say so rather than doing nothing.
      toast.add({ title: `Couldn’t copy ${label}`, type: "error" })
      return
    }
    setCopied(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1600)
  }

  return (
    <>
      <Button
        variant={variant}
        size={text ? "sm" : size}
        onClick={copy}
        // Phones: a 40px hit area around the 28px button, same look.
        className="relative max-sm:after:absolute max-sm:after:-inset-1.5"
        aria-label={text ? undefined : `Copy ${label}`}
      >
        {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
        {text ? (copied ? "Copied" : text) : null}
      </Button>
      {/* Outside the button: a labelled button’s contents are not read. */}
      <span className="sr-only" aria-live="polite">
        {copied ? `Copied ${label}` : ""}
      </span>
    </>
  )
}
