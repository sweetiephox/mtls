"use client"

import { useEffect } from "react"
import { useTheme } from "next-themes"

import { THEME_COLORS, type ThemeColors } from "@/lib/theme-color"

/** Where a tag's own (system-scheme) colour is kept while a theme overrides it. */
const ORIGINAL = "data-kit-theme-color"

/**
 * Keeps the browser chrome's colour on the page's theme. The layout's
 * `viewport.themeColor` (`themeColorTags()`) picks a tag by the system
 * scheme, which is right on first paint and while the theme is "system";
 * once the reader picks light or dark (ThemeToggle, the `d` key), every
 * theme-color tag takes that theme's colour, and going back to "system"
 * restores the tags as the layout wrote them. Renders nothing; mount it once,
 * inside ThemeProvider, in the root layout.
 *
 *   <ThemeProvider nonce={nonce}>
 *     <ThemeColor />
 *     …
 */
export function ThemeColor({
  colors = THEME_COLORS,
}: {
  /** The same colours the layout's `themeColorTags()` got. */
  colors?: ThemeColors
}) {
  const { theme, forcedTheme } = useTheme()
  const chosen = forcedTheme ?? theme
  const { light, dark } = colors
  useEffect(() => {
    const color = chosen === "light" ? light : chosen === "dark" ? dark : null
    applyThemeColor(color)
    if (color === null || typeof MutationObserver === "undefined") return
    // Next writes the head's tags again on a client navigation: keep them
    // on the chosen theme (applyThemeColor only writes what differs, so its
    // own change doesn't call it again).
    const observer = new MutationObserver(() => applyThemeColor(color))
    observer.observe(document.head, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["content"],
    })
    return () => observer.disconnect()
  }, [chosen, light, dark])
  return null
}

/**
 * Every `<meta name="theme-color">` to `color`, remembering what it said; null
 * puts back what each said before (the system-scheme tags).
 */
export function applyThemeColor(
  color: string | null,
  root: Document = document
) {
  for (const meta of root.querySelectorAll<HTMLMetaElement>(
    'meta[name="theme-color"]'
  )) {
    if (!meta.hasAttribute(ORIGINAL)) meta.setAttribute(ORIGINAL, meta.content)
    const next = color ?? meta.getAttribute(ORIGINAL) ?? meta.content
    if (meta.content !== next) meta.content = next
  }
}
