/**
 * The group editor (REVIEW 19, 21, 22): typed text is never dropped on
 * submit, long names keep their controls, and a save carries the revision it
 * was made against.
 */
import { useState } from "react"
import {
  act,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock(
  "next/navigation",
  async () => (await import("./next-mocks")).navigationMock
)
vi.mock("next/link", async () => ({
  default: (await import("./next-mocks")).LinkMock,
}))

import { GroupsInput, withPending } from "@/components/mtls/groups-input"
import { NewUserForm } from "@/components/mtls/new-user-form"
import { UserView } from "@/components/mtls/user-view"
import { ApiError, api, type UserDetail } from "@/lib/mtls-api"

import { setLocation } from "./next-mocks"

// These render whole kit forms; CI runners are slower than the 1s default wait.
configure({ asyncUtilTimeout: 5000 })

const LONG = "group-0123456789-abcdefghij-klmnopqrst-uvwxyz-ABCDEFGHIJ-KLMNOPQ"

describe("withPending", () => {
  it("adds a valid new name", () => {
    expect(withPending(["dev"], " ops ")).toEqual({
      groups: ["dev", "ops"],
      problem: null,
    })
  })
  it("changes nothing for blank text or a name already listed", () => {
    expect(withPending(["dev"], "  ")).toEqual({
      groups: ["dev"],
      problem: null,
    })
    expect(withPending(["dev"], "DEV")).toEqual({
      groups: ["dev"],
      problem: null,
    })
  })
  it("reports an invalid name and keeps the list", () => {
    expect(withPending(["dev"], "-bad")).toEqual({
      groups: ["dev"],
      problem: "Start with a letter or a digit.",
    })
    expect(withPending([], "x".repeat(65)).problem).toBe(
      "At most 64 characters."
    )
  })
})

function Harness({ initial = [] as string[] }) {
  const [groups, setGroups] = useState(initial)
  const [pending, setPending] = useState("")
  return (
    <GroupsInput
      id="g"
      label="Add a group"
      value={groups}
      onChange={setGroups}
      pending={pending}
      onPendingChange={setPending}
    />
  )
}

describe("GroupsInput", () => {
  it("names the textbox and keeps a remove button on a 64-character group", () => {
    render(<Harness initial={[LONG]} />)
    expect(
      screen.getByRole("textbox", { name: "Add a group" })
    ).toBeInTheDocument()
    const remove = screen.getByRole("button", { name: `Remove ${LONG}` })
    // The name wraps in its own span; the button never shrinks away.
    expect(screen.getByText(LONG)).toHaveClass("wrap-anywhere")
    expect(remove).toHaveClass("shrink-0")
    fireEvent.click(remove)
    expect(screen.queryByText(LONG)).not.toBeInTheDocument()
  })

  it("adds on Enter and refuses a duplicate", () => {
    render(<Harness initial={["dev"]} />)
    const box = screen.getByRole("textbox", { name: "Add a group" })
    fireEvent.change(box, { target: { value: "ops" } })
    fireEvent.keyDown(box, { key: "Enter" })
    expect(screen.getByText("ops")).toBeInTheDocument()
    expect(box).toHaveValue("")
    fireEvent.change(box, { target: { value: "DEV" } })
    fireEvent.click(screen.getByRole("button", { name: "Add" }))
    expect(screen.getByRole("alert")).toHaveTextContent("Already in the list.")
  })
})

describe("NewUserForm", () => {
  afterEach(() => vi.restoreAllMocks())

  function fill(name: string, group: string) {
    setLocation("/users/new")
    render(<NewUserForm />)
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: name },
    })
    fireEvent.change(screen.getByRole("textbox", { name: /Groups/ }), {
      target: { value: group },
    })
    fireEvent.click(screen.getByRole("button", { name: "Create user" }))
  }

  it("takes in a group typed but not added", async () => {
    const create = vi
      .spyOn(api, "createUser")
      .mockResolvedValue({ name: "bob" } as never)
    fill("bob", "typed-only")
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith("bob", ["typed-only"])
    )
  })

  it("stops on an invalid typed group instead of dropping it", async () => {
    const create = vi.spyOn(api, "createUser")
    fill("bob", "-bad")
    expect(
      await screen.findByText("Start with a letter or a digit.")
    ).toBeInTheDocument()
    expect(create).not.toHaveBeenCalled()
    expect(document.getElementById("user-groups")).toHaveFocus()
    expect(document.getElementById("user-groups")).toHaveValue("-bad")
  })
})

describe("the group editor on a user's page", () => {
  afterEach(() => vi.restoreAllMocks())

  const user = (revision: number, groups: string[]): UserDetail => ({
    name: "alice",
    groups,
    revision,
    created_at: "2026-12-01T00:00:00Z",
    created_by: "root",
    live_certs: 0,
    certs: [],
  })

  async function open(detail: UserDetail) {
    setLocation("/users/view", "name=alice")
    vi.spyOn(api, "overview").mockResolvedValue({
      users: 1,
      live_certs: 0,
      groups: 1,
      feed_last_poll_at: new Date().toISOString(),
    })
    const load = vi.spyOn(api, "user").mockResolvedValue(detail)
    render(<UserView />)
    await screen.findByRole("textbox", { name: "Add a group" })
    return load
  }

  it("saves typed text with the loaded revision", async () => {
    await open(user(3, ["dev"]))
    const save = vi
      .spyOn(api, "setGroups")
      .mockResolvedValue(user(4, ["dev", "ops"]))
    fireEvent.change(screen.getByRole("textbox", { name: "Add a group" }), {
      target: { value: "ops" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save groups" }))
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith("alice", ["dev", "ops"], 3)
    )
  })

  it("keeps the edits on a 409 and offers a reload", async () => {
    const load = await open(user(3, ["dev"]))
    vi.spyOn(api, "setGroups").mockRejectedValue(
      new ApiError(
        409,
        "alice's groups changed since you loaded it (revision 3, now 4): reload and try again",
        { code: "stale" }
      )
    )
    fireEvent.change(screen.getByRole("textbox", { name: "Add a group" }), {
      target: { value: "ops" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save groups" }))
    expect(
      await screen.findByText(/changed since you loaded it/)
    ).toBeInTheDocument()
    expect(screen.getByText("ops")).toBeInTheDocument()

    load.mockResolvedValue(user(4, ["dev", "cli"]))
    fireEvent.click(screen.getByRole("button", { name: "Reload the user" }))
    expect(
      await screen.findByText("Changed elsewhere since you started editing")
    ).toBeInTheDocument()
    // Still the operator's edits on screen, next to the server's groups.
    expect(screen.getByText("ops")).toBeInTheDocument()
    expect(screen.getByText("dev, cli", { exact: false })).toBeInTheDocument()
  })

  it("takes in a newer revision silently while nothing is edited", async () => {
    const load = await open(user(3, ["dev"]))
    load.mockResolvedValue(user(4, ["dev", "cli"]))
    await act(async () => {
      window.dispatchEvent(new Event("focus"))
    })
    expect(await screen.findByText("cli")).toBeInTheDocument()
    expect(
      screen.queryByText("Changed elsewhere since you started editing")
    ).not.toBeInTheDocument()
  })
})
