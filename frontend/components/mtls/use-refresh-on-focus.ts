"use client"

import { useEffect, useRef } from "react"

/**
 * Runs `refresh` when the window gets focus back (the operator returns from
 * another tab, window or the command line). Visibility alone misses a window
 * that stayed visible beside a terminal.
 */
export function useRefreshOnFocus(refresh: () => void) {
  const latest = useRef(refresh)
  useEffect(() => {
    latest.current = refresh
  })
  useEffect(() => {
    const onFocus = () => latest.current()
    window.addEventListener("focus", onFocus)
    return () => window.removeEventListener("focus", onFocus)
  }, [])
}
