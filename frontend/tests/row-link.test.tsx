import { readFileSync } from "node:fs"

import { fireEvent, render, screen, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const navigate = vi.fn()

// next/link without the app router: an <a> that reports where a plain
// click would navigate (modified clicks are left to the browser, as Link does).
vi.mock("next/link", () => ({
  default: ({
    href,
    onClick,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a
      // eslint-disable-next-line no-restricted-syntax -- the stand-in for next/link itself
      href={href}
      {...rest}
      onClick={(event) => {
        onClick?.(event)
        if (event.metaKey || event.ctrlKey || event.button !== 0) return
        event.preventDefault()
        navigate(href)
      }}
    />
  ),
}))

import { DataTable, type Columns } from "@/components/kit/data-table"
import { LinkButton } from "@/components/kit/link-button"
import { Stat } from "@/components/kit/stat"

type Row = { name: string; owner: string }
const ROWS: Row[] = [
  { name: "alpha", owner: "team-a" },
  { name: "beta", owner: "team-b" },
]
const COLUMNS: Columns<Row> = [
  { accessorKey: "name", header: "Name" },
  {
    id: "owner",
    header: "Owner",
    cell: ({ row }) => (
      <LinkButton size="xs" href={`/owners/${row.original.owner}`}>
        {row.original.owner}
      </LinkButton>
    ),
  },
]

function renderTable(rowHref?: (r: Row) => string) {
  return render(
    <DataTable
      columns={COLUMNS}
      data={ROWS}
      getRowId={(r) => r.name}
      rowHref={rowHref}
      rowLabel={(r) => `Open ${r.name}`}
      empty="none"
    />
  )
}

beforeEach(() => navigate.mockClear())

describe("rows that open (DESIGN.md › Rows that open)", () => {
  it("the whole row is one named link stretched over it", () => {
    renderTable((r) => `/items/${r.name}`)
    const link = screen.getByRole("link", { name: "Open alpha" })
    expect(link.getAttribute("href")).toBe("/items/alpha")
    expect(link.className).toMatch(/\babsolute\b/)
    expect(link.className).toMatch(/\binset-0\b/)
    expect(link.className).toContain("focus-visible:ring-inset")
    expect(link.closest("tr")?.className).toContain("row-host")
    // No extra open column: one cell per column.
    expect(link.closest("tr")?.querySelectorAll("td")).toHaveLength(2)
  })

  it("Enter opens the focused row; ↓ moves to the next row", () => {
    renderTable((r) => `/items/${r.name}`)
    const first = screen.getByRole("link", { name: "Open alpha" })
    first.focus()
    fireEvent.keyDown(first, { key: "ArrowDown" })
    const second = screen.getByRole("link", { name: "Open beta" })
    expect(document.activeElement).toBe(second)
    fireEvent.keyDown(second, { key: "Enter" })
    expect(navigate).toHaveBeenCalledExactlyOnceWith("/items/beta")
  })

  it("a link inside the row keeps its own click", () => {
    renderTable((r) => `/items/${r.name}`)
    const owner = screen.getByRole("link", { name: "team-a" })
    expect(owner.closest("[data-row-link]")).toBeNull()
    fireEvent.click(owner)
    expect(navigate).toHaveBeenCalledExactlyOnceWith("/owners/team-a")
  })

  it("rows that open nothing have no link, hover or pointer", () => {
    renderTable()
    const table = screen.getByRole("table")
    expect(within(table).queryByRole("link", { name: /^Open / })).toBeNull()
    expect(document.querySelector(".row-host")).toBeNull()
  })

  it("a stat with href is a whole-cell link", () => {
    render(<Stat label="Failed today" value="3" href="/items?state=failed" />)
    const link = screen.getByRole("link", { name: "Open Failed today" })
    expect(link.getAttribute("href")).toBe("/items?state=failed")
  })

  it("a table row is not a hover target unless it opens something", () => {
    const table = readFileSync("components/ui/table.tsx", "utf8")
    const row = table.slice(table.indexOf("function TableRow"))
    expect(row.slice(0, row.indexOf("}\n"))).not.toMatch(/\bhover:bg-/)
  })
})
