"use client"

import { useEffect, useRef, useState } from "react"

import { MIN_LOADING_MS } from "@/lib/min-duration"

/**
 * `active`, held true for at least `min` ms once it turns true: give it a busy
 * or loading flag and show the spinner from what it returns, so an action that
 * finishes in 80ms still plays the animation for half a second.
 *
 *   const spinning = useMinDuration(busy)
 *   {spinning ? <Spinner aria-hidden /> : icon}
 */
export function useMinDuration(active: boolean, min = MIN_LOADING_MS): boolean {
  const [held, setHeld] = useState(active)
  // When it turned on: set by the effect below (render stays pure).
  const since = useRef<number | null>(null)

  // Turning on shows at once (adjusting state during render, per the React docs).
  if (active && !held) setHeld(true)

  useEffect(() => {
    if (active) {
      since.current ??= Date.now()
      return
    }
    if (since.current === null) return
    const left = since.current + min - Date.now()
    if (left <= 0) {
      since.current = null
      setHeld(false)
      return
    }
    const timer = setTimeout(() => {
      since.current = null
      setHeld(false)
    }, left)
    return () => clearTimeout(timer)
  }, [active, min])

  return active || held
}
