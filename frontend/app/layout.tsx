import type { Metadata, Viewport } from "next"
import localFont from "next/font/local"

import "./globals.css"
// The panel's own CSS, layered after the kit's (globals.css imports kit.css).
import "./panel.css"
import { ThemeColor } from "@/components/kit/theme-color"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/toast"
import { TooltipProvider } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { kitConfig } from "@/kit.config"
import { themeColorTags } from "@/lib/theme-color"

// Fonts are bundled from npm packages at build time: the page's CSP allows
// 'self' only, and the build must not need the network.
const fontSans = localFont({
  src: "../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-sans",
})
const fontMono = localFont({
  src: "../node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-mono",
})

export const metadata: Metadata = {
  title: {
    default: kitConfig.productName,
    template: `%s · ${kitConfig.productName}`,
  },
  description: kitConfig.description,
}

// The browser chrome matches globals.css --background (light / dark).
export const viewport: Viewport = {
  themeColor: themeColorTags(),
}

/**
 * Rendered once at build time (static export). next-themes' no-flash script
 * lands in every page's HTML, where the Go server hashes it into the CSP.
 */
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn(
        "antialiased",
        fontSans.variable,
        fontMono.variable,
        "font-sans"
      )}
    >
      <body>
        <ThemeProvider>
          <ThemeColor />
          <TooltipProvider>
            <Toaster>{children}</Toaster>
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
