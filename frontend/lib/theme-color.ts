/**
 * The browser chrome's colour (mobile address bar, PWA title bar) per theme:
 * globals.css --background, light oklch(1 0 0) and dark oklch(0.145 0 0). A
 * meta tag can't read a CSS variable, so these are its sRGB values. Shared by
 * the root layout's `viewport` (server) and `<ThemeColor>` (client).
 */
export const THEME_COLORS = { light: "#ffffff", dark: "#0a0a0a" } as const

export type ThemeColors = { light: string; dark: string }

/**
 * The root layout's `viewport.themeColor`: one tag per system scheme, right
 * from the first paint (before any script). `<ThemeColor>` then follows a
 * theme the reader picked over the system's.
 */
export function themeColorTags(colors: ThemeColors = THEME_COLORS) {
  return [
    { media: "(prefers-color-scheme: light)", color: colors.light },
    { media: "(prefers-color-scheme: dark)", color: colors.dark },
  ]
}
