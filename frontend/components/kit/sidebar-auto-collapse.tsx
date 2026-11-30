"use client"

import { useEffect, useLayoutEffect, useRef } from "react"

import { useSidebar } from "@/components/ui/sidebar"

/** md ≤ width < lg: the expanded sidebar would leave ~500px for tables. */
const TABLET = "(min-width: 768px) and (max-width: 1023px)"

const writeCookie = (open: boolean) => {
  document.cookie = `sidebar_state=${open}; path=/; max-age=${60 * 60 * 24 * 7}`
}

/**
 * Folds the sidebar to its icon rail on tablet widths and gives it back
 * when the window grows to lg again. The user's saved preference (the
 * `sidebar_state` cookie) is left as it was, so a desktop reload is unchanged.
 * Renders nothing; must sit inside AppShell (SidebarProvider).
 */
export function SidebarAutoCollapse() {
  const { open, setOpen } = useSidebar()
  const openRef = useRef(open)
  const saved = useRef<boolean | null>(null)

  useEffect(() => {
    openRef.current = open
  }, [open])

  // Layout effect: fold before the first client paint after hydration.
  useLayoutEffect(() => {
    const mql = window.matchMedia(TABLET)
    const apply = () => {
      if (mql.matches) {
        if (saved.current === null) {
          saved.current = openRef.current
          if (openRef.current) {
            // The server rendered it expanded (the cookie): fold it without
            // the 200ms width transition, so a tablet reload shows no
            // collapse animation (the flag lives two frames).
            const root = document.documentElement
            root.dataset.sidebarInstant = ""
            requestAnimationFrame(() =>
              requestAnimationFrame(() => delete root.dataset.sidebarInstant)
            )
            setOpen(false)
            writeCookie(saved.current)
          }
        }
      } else if (saved.current !== null) {
        const restore = saved.current
        saved.current = null
        if (restore !== openRef.current) setOpen(restore)
      }
    }
    apply()
    mql.addEventListener("change", apply)
    return () => mql.removeEventListener("change", apply)
  }, [setOpen])

  return null
}
