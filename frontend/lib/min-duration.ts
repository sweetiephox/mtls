/**
 * Loading animations play for at least MIN_LOADING_MS once they appear: a
 * request that answers sooner waits out the rest before its result replaces
 * the skeleton or spinner, so nothing flickers on and off (DESIGN.md › States).
 * Indicators that only appear after a delay (usePoll's 150ms) count from when
 * they appeared; one that never appeared waits for nothing.
 */
export const MIN_LOADING_MS = 500

/** What is left of the minimum for an indicator shown at `shownAt` (null: never shown). */
export function remainingMs(
  shownAt: number | null,
  now = Date.now(),
  min = MIN_LOADING_MS
): number {
  return shownAt === null ? 0 : Math.max(0, shownAt + min - now)
}

/** Resolves once the indicator shown at `shownAt` has played its minimum (or on abort). */
export function waitOutMinimum(
  shownAt: number | null,
  signal?: AbortSignal,
  min = MIN_LOADING_MS
): Promise<void> {
  const ms = remainingMs(shownAt, Date.now(), min)
  if (ms === 0 || signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal?.removeEventListener("abort", done)
      resolve()
    }
    signal?.addEventListener("abort", done, { once: true })
  })
}
