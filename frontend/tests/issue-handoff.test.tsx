/**
 * The one-time credential handoff (REVIEW 20, 23): a response is only used
 * when it is complete, anything else after a 2xx is "outcome unknown", and
 * the result stays guarded until the operator confirms both are saved.
 */
import {
  configure,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock(
  "next/navigation",
  async () => (await import("./next-mocks")).navigationMock
)
vi.mock("next/link", async () => ({
  default: (await import("./next-mocks")).LinkMock,
}))
vi.mock("@/lib/download", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/download")>()),
  saveFile: vi.fn(),
}))

import {
  IssueForm,
  keepOutcome,
  type Outcome,
} from "@/components/mtls/issue-form"
import { saveFile } from "@/lib/download"
import {
  ApiError,
  api,
  onForbidden,
  parseIssued,
  type Issued,
} from "@/lib/mtls-api"

import { setLocation } from "./next-mocks"

// These render whole kit forms; CI runners are slower than the 1s default wait.
configure({ asyncUtilTimeout: 5000 })

const CERT = {
  serial: "7dcbc38e04250000",
  username: "alice",
  label: "",
  fingerprint: "ab".repeat(32),
  not_before: "2026-12-01T00:00:00Z",
  not_after: "2027-12-01T00:00:00Z",
  created_at: "2026-12-01T00:00:00Z",
  created_by: "root",
  revoked_at: null,
  status: "live" as const,
}
const ISSUED: Issued = {
  cert: CERT,
  p12: "AAAA",
  password: "not-a-real-password",
  filename: "alice-7dcbc38e.p12",
}

describe("parseIssued", () => {
  it("accepts a complete answer", () => {
    expect(parseIssued(ISSUED)).toEqual(ISSUED)
  })
  it.each([
    ["nothing", undefined],
    ["an empty object", {}],
    ["no serial", { ...ISSUED, cert: { ...CERT, serial: "" } }],
    ["no owner", { ...ISSUED, cert: { ...CERT, username: undefined } }],
    ["no .p12", { ...ISSUED, p12: undefined }],
    ["no password", { ...ISSUED, password: "" }],
    ["no filename", { ...ISSUED, filename: undefined }],
    ["a list", [ISSUED]],
  ])("refuses %s", (_, value) => {
    expect(parseIssued(value)).toBeNull()
  })
  it("needs no .p12 for a CSR", () => {
    expect(parseIssued({ cert: CERT, filename: "x.crt" }, true)).not.toBeNull()
  })
})

describe("the API client after a write", () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchMock.mockReset()
  })
  const answer = (status: number, body: string) =>
    new Response(body || null, {
      status,
      headers: { "Content-Type": "application/json" },
    })

  it("returns a complete issue answer", async () => {
    fetchMock.mockResolvedValue(answer(201, JSON.stringify(ISSUED)))
    await expect(api.issue("alice", {})).resolves.toEqual(ISSUED)
  })

  it.each([
    ["an empty body", ""],
    ["a body that isn't JSON", "<html>bad gateway</html>"],
    ["an incomplete answer", JSON.stringify({ cert: CERT, filename: "x" })],
  ])("treats %s after 201 as outcome unknown", async (_, body) => {
    fetchMock.mockResolvedValue(answer(201, body))
    const error = await api.issue("alice", {}).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).outcomeUnknown).toBe(true)
  })

  it("treats a body lost on the way as outcome unknown", async () => {
    const response = answer(201, "{}")
    vi.spyOn(response, "text").mockRejectedValue(new TypeError("network"))
    fetchMock.mockResolvedValue(response)
    const error = (await api
      .issue("alice", {})
      .catch((e: unknown) => e)) as ApiError
    expect(error.outcomeUnknown).toBe(true)
  })

  it("keeps a refusal a plain error (a retry is safe)", async () => {
    fetchMock.mockResolvedValue(
      answer(400, JSON.stringify({ error: "bad label" }))
    )
    const error = (await api
      .issue("alice", {})
      .catch((e: unknown) => e)) as ApiError
    expect(error.outcomeUnknown).toBe(false)
    expect(error.message).toBe("bad label")
  })

  it("sends exactly {} to revoke", async () => {
    fetchMock.mockResolvedValue(answer(200, JSON.stringify(CERT)))
    await api.revoke(CERT.serial)
    expect(fetchMock.mock.calls[0][1].body).toBe("{}")
  })

  it("sends the loaded revision with a group change", async () => {
    fetchMock.mockResolvedValue(
      answer(
        200,
        JSON.stringify({ name: "alice", groups: ["dev"], revision: 4 })
      )
    )
    await api.setGroups("alice", ["dev"], 3)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      groups: ["dev"],
      revision: 3,
    })
  })

  it("tells listeners about a 403", async () => {
    const listener = vi.fn()
    const off = onForbidden(listener)
    fetchMock.mockResolvedValue(answer(403, JSON.stringify({ error: "no" })))
    await api.users().catch(() => {})
    off()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe("keepOutcome", () => {
  const unsaved = {
    kind: "issued" as const,
    issued: ISSUED,
    downloaded: true,
    saved: false,
  } satisfies Outcome
  it("keeps an unsaved credential whatever the address says", () => {
    expect(keepOutcome(unsaved, "bob")).toBe(true)
  })
  it("drops a saved one when the address names someone else", () => {
    expect(keepOutcome({ ...unsaved, saved: true }, "bob")).toBe(false)
    expect(keepOutcome({ ...unsaved, saved: true }, "ALICE")).toBe(true)
  })
  it("drops an unknown outcome for another user", () => {
    expect(keepOutcome({ kind: "unknown", user: "alice" }, "bob")).toBe(false)
  })
})

describe("IssueForm", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.mocked(saveFile).mockReset()
  })

  function issueFor(name: string) {
    setLocation("/users/issue", `name=${name}`)
    return render(<IssueForm />)
  }

  it("guards the result until both are confirmed saved", async () => {
    vi.spyOn(api, "issue").mockResolvedValue(ISSUED)
    issueFor("alice")
    fireEvent.click(screen.getByRole("button", { name: "Issue certificate" }))

    const download = await screen.findByRole("button", {
      name: "Download .p12",
    })
    // The long filename is its own line, not the button's label.
    expect(screen.getByText(ISSUED.filename)).toBeInTheDocument()
    const saved = screen.getByRole("checkbox", {
      name: "I saved the .p12 file and its password",
    })
    expect(saved).toHaveAttribute("aria-disabled", "true")

    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    expect(
      await screen.findByText("Leave without the .p12?")
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

    // Downloading alone isn't enough: leaving still asks.
    fireEvent.click(download)
    expect(saveFile).toHaveBeenCalledWith(
      ISSUED.filename,
      expect.any(Uint8Array),
      "application/x-pkcs12"
    )
    await waitFor(() => expect(saved).not.toHaveAttribute("aria-disabled"))
    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    expect(
      await screen.findByText("Saved the password too?")
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await waitFor(() =>
      expect(
        screen.queryByText("Saved the password too?")
      ).not.toBeInTheDocument()
    )

    fireEvent.click(saved)
    await waitFor(() => expect(saved).toHaveAttribute("aria-checked", "true"))
    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  })

  it("binds the result to the certificate's owner across a new target", async () => {
    vi.spyOn(api, "issue").mockResolvedValue(ISSUED)
    const view = issueFor("alice")
    fireEvent.click(screen.getByRole("button", { name: "Issue certificate" }))
    await screen.findByRole("button", { name: "Download .p12" })

    setLocation("/users/issue", "name=bob")
    view.rerender(<IssueForm />)
    expect(
      screen.getByRole("button", { name: "Download .p12" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Still the certificate for alice")
    ).toBeInTheDocument()
  })

  it("starts the form over when the target changes", () => {
    const view = issueFor("alice")
    const label = screen.getByRole("textbox", { name: /Label/ })
    fireEvent.change(label, { target: { value: "laptop" } })
    expect(label).toHaveValue("laptop")

    setLocation("/users/issue", "name=bob")
    view.rerender(<IssueForm />)
    expect(screen.getByRole("textbox", { name: /Label/ })).toHaveValue("")
  })

  it("asks before leaving while the request runs", async () => {
    vi.spyOn(api, "issue").mockReturnValue(new Promise(() => {}))
    issueFor("alice")
    fireEvent.click(screen.getByRole("button", { name: "Issue certificate" }))
    await act(async () => {})
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(await screen.findByText("Leave while issuing?")).toBeInTheDocument()
  })

  it("offers no retry when the outcome is unknown", async () => {
    vi.spyOn(api, "issue").mockRejectedValue(
      new ApiError(201, "lost", undefined, true)
    )
    issueFor("alice")
    fireEvent.click(screen.getByRole("button", { name: "Issue certificate" }))

    expect(
      await screen.findByText("The certificate may have been issued")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Check certificates" })
    ).toHaveAttribute("href", "/certs?user=alice")
    expect(
      screen.queryByRole("button", { name: "Issue certificate" })
    ).not.toBeInTheDocument()
  })

  it("lets a refused request be fixed and sent again", async () => {
    vi.spyOn(api, "issue").mockRejectedValue(new ApiError(400, "bad label"))
    issueFor("alice")
    fireEvent.click(screen.getByRole("button", { name: "Issue certificate" }))
    expect(await screen.findByText("bad label")).toBeInTheDocument()
    // The busy label may still show for a render after the error (slow CI)
    expect(
      await screen.findByRole("button", { name: "Issue certificate" })
    ).toBeEnabled()
  })
})
