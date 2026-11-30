/**
 * Design rules that the linter can't see (eslint.config.mjs has the rest):
 * they grep the source or render the kit's components. A failure names the
 * file and line; fix the code, not the test.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { CappedList } from "@/components/kit/capped-list"
import { StatusBadge } from "@/components/kit/status-badge"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"

/** Every .ts / .tsx / .css under a directory (or the file itself). */
function sources(dir: string): string[] {
  if (!statSync(dir).isDirectory())
    return /\.(tsx?|css|mjs)$/.test(dir) ? [dir] : []
  return readdirSync(dir).flatMap((name) => sources(join(dir, name)))
}

/** Source lines with their location, comments left out. */
const code = (path: string) =>
  readFileSync(path, "utf8")
    .split("\n")
    .map((line, i) => ({ line, at: `${path}:${i + 1}` }))
    .filter(({ line }) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line))

const app = () => [...sources("app"), ...sources("components")]

describe("one dropdown family", () => {
  it("no native <select>, NativeSelect, datalist or OS date/time input", () => {
    const offenders = app()
      .filter((p) => !p.includes("components/ui/"))
      .flatMap((p) =>
        code(p)
          .filter(({ line }) =>
            /<select\b|<datalist\b|NativeSelect|native-select|type="(date|time|datetime-local|month|week|color)"/.test(
              line
            )
          )
          .map(({ at }) => at)
      )
    expect(offenders).toEqual([])
  })
})

describe("the wheel is never swallowed", () => {
  it("overscroll-contain only in popups (FadeScroll contain, ui primitives)", () => {
    const offenders = app()
      .filter((p) => !p.includes("components/ui/"))
      .flatMap((p) =>
        code(p)
          .filter(({ line }) =>
            /overscroll-(contain|none)|overscroll-behavior/.test(line)
          )
          .map(({ at }) => at)
      )
      // FadeScroll applies it only with `contain`; the shell's one scroller
      // and html/body (kit.css) are the page itself.
      .filter(
        (at) =>
          !at.startsWith("components/kit/capped-list.tsx") &&
          !at.startsWith("app/kit.css")
      )
    expect(offenders).toEqual([])
  })
})

describe("anchors", () => {
  it("no asymmetric cell padding", () => {
    const offenders = app().flatMap((p) =>
      code(p)
        .filter(({ line }) =>
          /pb-\[9px\]|padding-block:\s*[\d.]+rem\s+[\d.]+rem/.test(line)
        )
        .map(({ at }) => at)
    )
    expect(offenders).toEqual([])
  })
})

// A placeholder says what belongs in the field, never a sample entry.
// (Stat's `hint` is a caption under a figure, not an input hint: not scanned.)
const PROP =
  /\b(placeholder)=(?:"([^"]*)"|\{\s*"([^"]*)"\s*\}|\{\s*`([^`]*)`\s*\})/g
const SAMPLE: [RegExp, string][] = [
  [/\be\.g\./i, "an “e.g.” sample"],
  [/\bfor example\b/i, "a “for example” sample"],
  [/\b\w+\.(ru|com|kz|by|uz|io|dev|org|net)\b/i, "a domain"],
  [/\b\d{1,2}:\d{2}\b/, "a time"],
  [/\b[a-z]+_[A-Za-z0-9]+\b/, "a snake_case sample"],
  [/\b\d{2,}\b/, "a sample id or number"],
]

describe("hints are generic", () => {
  const hints = app().flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(PROP)].map((m) => ({
      file,
      prop: m[1],
      text: (m[2] ?? m[3] ?? m[4] ?? "").replace(/\$\{[^}]*\}/g, ""),
    }))
  )

  it("finds the hints at all", () => {
    expect(hints.length).toBeGreaterThan(0)
  })

  it("no placeholder shows a sample entry", () => {
    const bad = hints.flatMap((h) =>
      SAMPLE.filter(([re]) => re.test(h.text)).map(
        ([, why]) => `${h.file}: ${h.prop}="${h.text}" (${why})`
      )
    )
    expect(bad).toEqual([])
  })
})

describe("no host coupling in kit code", () => {
  // The kit is product-neutral: names, headers and deploy targets come from
  // kit.config.ts and the templates' placeholders. (Word boundaries spare
  // browser names that merely contain a banned word.) A panel has no
  // templates/ or bin/: paths that don't exist are skipped.
  const KIT = [
    "app/api",
    "app/healthz",
    "app/kit.css",
    "app/globals.css",
    "app/layout.tsx",
    "components/kit",
    "components/ui",
    "hooks",
    "lib",
    "kit.config.ts",
    "next.config.ts",
    "eslint.config.mjs",
    "templates",
    "bin",
    "kit.manifest.json",
  ]

  it("no source-company names or their X-*-* headers", () => {
    // Built from parts, so this file doesn't match itself.
    const banned = new RegExp(
      ["\\bf" + "ox\\b", "brand" + "quad", "x-f" + "ox-"].join("|"),
      "i"
    )
    const offenders = KIT.filter((p) => existsSync(p)).flatMap((p) =>
      statSync(p).isDirectory()
        ? readdirSync(p, { recursive: true }).map((f) => join(p, String(f)))
        : [p]
    )
      .filter((p) => statSync(p).isFile())
      .flatMap((p) =>
        readFileSync(p, "utf8")
          .split("\n")
          .map((line, i) => ({ line, at: `${p}:${i + 1}` }))
          .filter(({ line }) => banned.test(line))
          .map(({ at }) => at)
      )
    expect(offenders).toEqual([])
  })
})

describe("badges", () => {
  it("take their size from the place by default, overridable per badge", () => {
    render(
      <>
        <StatusBadge look={{ tone: "ok", label: "fine" }} />
        <StatusBadge look={{ tone: "ok", label: "big" }} size="regular" />
      </>
    )
    expect(
      screen.getByText("fine").closest("[data-slot=badge]")
    ).not.toHaveAttribute("data-badge-size")
    expect(
      screen.getByText("big").closest("[data-slot=badge]")
    ).toHaveAttribute("data-badge-size", "regular")
  })
})

describe("CappedList", () => {
  it("shows cap rows, then Show all N; never folds one hidden row", () => {
    const rows = Array.from({ length: 30 }, (_, i) => `row ${i}`)
    render(
      <CappedList
        items={rows}
        cap={10}
        noun="rows"
        getKey={(r) => r}
        renderItem={(r) => r}
      />
    )
    expect(screen.queryByText("row 10")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Show all 30 rows" }))
    expect(screen.getByText("row 29")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Show fewer" })
    ).toBeInTheDocument()
  })

  it("lists cap + 1 items in full", () => {
    const rows = Array.from({ length: 11 }, (_, i) => `item ${i}`)
    render(
      <CappedList
        items={rows}
        cap={10}
        noun="items"
        getKey={(r) => r}
        renderItem={(r) => r}
      />
    )
    expect(screen.getByText("item 10")).toBeInTheDocument()
    expect(screen.queryByRole("button")).toBeNull()
  })
})

describe("tabs", () => {
  it("one style: line tabs render the segmented track, no underline", () => {
    render(
      <Tabs defaultValue="a">
        <TabsList variant="line">
          <TabsTrigger value="a">A</TabsTrigger>
        </TabsList>
      </Tabs>
    )
    expect(screen.getByRole("tablist").className).toContain("bg-muted")
    expect(screen.getByRole("tab").className).not.toContain("after:")
  })
})
