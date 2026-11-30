"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import { waitOutMinimum } from "@/lib/min-duration"
import { visibleText } from "@/lib/visible-text"

export type PollState<T> = {
  data: T | undefined
  error: string | null
  /**
   * A request is in flight and has taken longer than 150ms. Once shown, it and
   * the skeleton stay at least 500ms: an earlier answer waits out the rest
   * (lib/min-duration.ts).
   */
  loading: boolean
  /** True only until the first answer, so a refresh never flashes the skeleton. */
  initial: boolean
  /** When the displayed data arrived, for <Freshness>. */
  updatedAt: number | null
  /**
   * When the request behind the displayed data was sent. Compare a local
   * edit's time with this, not with updatedAt: a poll sent before the edit
   * can land after it and still carry the old value.
   */
  requestedAt: number | null
  /** Abort any request in flight and fetch again now. */
  reload: () => void
}

type Snapshot<T> = {
  key: string
  data: T | undefined
  error: string | null
  initial: boolean
  updatedAt: number | null
  requestedAt: number | null
}

const fresh = <T>(key: string): Snapshot<T> => ({
  key,
  data: undefined,
  error: null,
  initial: true,
  updatedAt: null,
  requestedAt: null,
})

/**
 * Fetch on mount and every `every` ms, keeping the last good value on screen
 * while a refresh runs.
 *
 * - The fetcher gets an AbortSignal: pass it to request() so a superseded or
 *   unmounted poll is cancelled, not just ignored.
 * - A hidden tab stops polling and catches up when it becomes visible.
 * - After failures in a row it backs off: the 2nd waits 2 intervals, the 3rd
 *   4, then 8 at most. The first good answer, `reload`, or a new `key`
 *   starts the count over: one resource's failures never slow another's
 *   polling, and a reload that fails again waits one interval, not eight.
 * - Change `key` to switch to another resource: the state starts over, so the
 *   previous resource is never shown as the current one.
 *
 *   const poll = usePoll((signal) => api.nodes({ signal }), { every: 15_000 })
 */
export function usePoll<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  {
    every = 0,
    key = "",
    delayFirst = false,
    showing = false,
  }: {
    every?: number
    key?: string
    /**
     * Skip the fetch on mount: the first one comes after `every` (the page already has
     * the data, seeded by its server render: useLive). A new key or interval fetches at
     * once as ever.
     */
    delayFirst?: boolean
    /**
     * The caller already shows data for this key (a seed, even an old one being
     * read again): the first answer replaces it like a refresh, not a skeleton,
     * so it isn't held back for the skeleton's minimum time.
     */
    showing?: boolean
  } = {}
): PollState<T> {
  const [snapshot, setSnapshot] = useState<Snapshot<T>>(() => fresh(key))
  const [loading, setLoading] = useState(!(delayFirst && every > 0))
  // whether the mount's fetch was skipped already (delayFirst): only the first one is
  const started = useRef(false)
  const generation = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const latest = useRef(fetcher)
  const showingNow = useRef(showing)

  useEffect(() => {
    latest.current = fetcher
    showingNow.current = showing
  })

  // A new key starts over (adjusting state during render, per the React docs).
  if (snapshot.key !== key) setSnapshot(fresh(key))

  // A tick never aborts an answer still on its way: with a backend slower
  // than `every`, aborting on every tick meant no answer ever landed.
  const inFlight = useRef(false)
  // Failures in a row, and the ticks still to skip before the next try.
  const misses = useRef(0)
  const skip = useRef(0)
  // Whether this key has had an answer: until then the skeleton is on screen.
  const answered = useRef(false)

  const run = useCallback(async () => {
    const mine = ++generation.current
    inFlight.current = true
    controller.current?.abort()
    const abort = new AbortController()
    controller.current = abort
    const requestedAt = Date.now()
    const slow = setTimeout(() => {
      if (mine === generation.current) setLoading(true)
    }, 150)
    // When the loading UI appeared for this request: the skeleton from the
    // start, the refresh indicator after 150ms (null if it never did).
    const shownAt = () =>
      !answered.current && !showingNow.current
        ? requestedAt
        : Date.now() - requestedAt >= 150
          ? requestedAt + 150
          : null
    try {
      const value = await latest.current(abort.signal)
      await waitOutMinimum(shownAt(), abort.signal)
      if (mine !== generation.current) return
      answered.current = true
      misses.current = 0
      skip.current = 0
      setSnapshot({
        key,
        data: value,
        error: null,
        initial: false,
        updatedAt: Date.now(),
        requestedAt,
      })
    } catch (caught) {
      if (mine !== generation.current || abort.signal.aborted) return
      await waitOutMinimum(shownAt(), abort.signal)
      if (mine !== generation.current || abort.signal.aborted) return
      answered.current = true
      misses.current++
      skip.current = Math.min(2 ** (misses.current - 1), 8) - 1
      const message =
        caught instanceof Error && caught.message
          ? visibleText(caught.message)
          : "The request failed."
      setSnapshot((previous) => ({
        ...previous,
        key,
        error: message,
        initial: false,
      }))
    } finally {
      clearTimeout(slow)
      if (mine === generation.current) {
        setLoading(false)
        inFlight.current = false
      }
    }
  }, [key])

  const reload = useCallback(() => {
    misses.current = 0
    skip.current = 0
    run()
  }, [run])

  // The backoff belongs to one resource: a new key starts it over.
  const countedKey = useRef(key)

  useEffect(() => {
    if (countedKey.current !== key) {
      countedKey.current = key
      misses.current = 0
      skip.current = 0
      answered.current = false
    }
    // Subscribing to an external source: the first fetch belongs here (unless the page
    // was seeded: delayFirst, then the first tick does it).
    if (delayFirst && every > 0 && !started.current) {
      started.current = true
      answered.current = true // seeded: the page shows data, not a skeleton
    } else {
      started.current = true
      run()
    }
    const stop = () => {
      generation.current++
      controller.current?.abort()
    }
    if (!every) return stop
    const tick = () => {
      if (document.visibilityState !== "visible" || inFlight.current) return
      if (skip.current > 0) {
        skip.current--
        return
      }
      run()
    }
    // Coming back to the tab catches up at once, backoff or not.
    const onVisible = () => {
      skip.current = 0
      tick()
    }
    const timer = setInterval(tick, every)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      stop()
      clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [run, every, delayFirst, key])

  return {
    data: snapshot.data,
    error: snapshot.error,
    loading,
    initial: snapshot.initial,
    updatedAt: snapshot.updatedAt,
    requestedAt: snapshot.requestedAt,
    reload,
  }
}
