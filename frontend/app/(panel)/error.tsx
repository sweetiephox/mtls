"use client"

import { ErrorState } from "@/components/kit/states"

/** A page that threw while rendering: plain copy, and Retry renders it again. */
export default function PanelError({
  error,
  reset,
}: {
  error: unknown
  reset: () => void
}) {
  return (
    <ErrorState title="Couldn’t show this page" error={error} onRetry={reset} />
  )
}
