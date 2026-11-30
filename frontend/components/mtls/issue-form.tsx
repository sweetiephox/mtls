"use client"

import { useState } from "react"
import { useSearchParams } from "next/navigation"
import {
  CheckIcon,
  CircleHelpIcon,
  DownloadIcon,
  TriangleAlertIcon,
} from "lucide-react"

import { FormBar, focusFormBarStatus } from "@/components/kit/form-bar"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/kit/leave-guard"
import { LinkButton } from "@/components/kit/link-button"
import { PageHeader } from "@/components/kit/page-header"
import { SecretField } from "@/components/kit/secret-field"
import { SelectField } from "@/components/kit/select-field"
import { Facts } from "@/components/kit/facts"
import { Time } from "@/components/kit/time"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { fromBase64, saveFile, shortHex } from "@/lib/download"
import { userHref } from "@/lib/entities"
import { ApiError, api, messageOf, type Issued } from "@/lib/mtls-api"
import { NAME_HINT, nameProblem } from "@/lib/names"

type Compat = "compatible" | "modern"

const COMPAT = [
  {
    value: "compatible" as const,
    label: "macOS/iOS compatible",
    hint: "3DES",
  },
  { value: "modern" as const, label: "Modern", hint: "AES-256" },
]

const MAX_DAYS = 825

/**
 * What the page holds besides the form: a one-time credential (bound to the
 * certificate's own user, whatever the address says now), or an issue whose
 * outcome is unknown.
 */
export type Outcome =
  | { kind: "issued"; issued: Issued; downloaded: boolean; saved: boolean }
  | { kind: "unknown"; user: string }

/**
 * After the address names `target`: whether `outcome` still shows. A
 * credential not yet confirmed as saved always does (it can't be shown
 * again); anything else belongs to the user it was for.
 */
export function keepOutcome(outcome: Outcome | null, target: string): boolean {
  if (!outcome) return false
  if (outcome.kind === "issued") {
    if (!outcome.saved) return true
    return sameName(outcome.issued.cert.username, target)
  }
  return sameName(outcome.user, target)
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** The certificates of `user`, where a maybe-issued one can be checked and revoked. */
export const certsOfHref = (user: string) =>
  `/certs?user=${encodeURIComponent(user)}`

/** /users/issue?name=…: a new certificate, its key made on the server and shown once. */
export function IssueForm() {
  const name = useSearchParams().get("name") ?? ""
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  // A new target starts over (adjusting state during render), except for a
  // credential the operator hasn't confirmed saving.
  const [target, setTarget] = useState(name)
  if (target !== name) {
    setTarget(name)
    if (!keepOutcome(outcome, name)) setOutcome(null)
  }

  const issued = outcome?.kind === "issued" ? outcome : null
  const owner = issued ? issued.issued.cert.username : name
  // One guard for the whole handoff, so it never lapses between the request
  // and its result: on while issuing, and until the result is confirmed saved.
  const [busy, setBusy] = useState(false)
  const guard = useLeaveGuard(busy || (issued !== null && !issued.saved))

  return (
    <div className="grid min-w-0 grid-cols-1 gap-8">
      <PageHeader
        back={{
          href: owner ? userHref(owner) : "/users",
          label: owner || "Users",
        }}
        title="Issue certificate"
        description={
          owner ? (
            <span className="wrap-anywhere">
              For <span className="font-mono">{owner}</span>.{" "}
              {issued
                ? "Save the .p12 and its password now: neither is kept."
                : "The private key is made here, packed into a password-protected .p12 and not kept."}
            </span>
          ) : (
            "No user was named in the address."
          )
        }
      />
      {issued ? (
        <IssuedPanel
          issued={issued.issued}
          downloaded={issued.downloaded}
          onDownloaded={() => setOutcome({ ...issued, downloaded: true })}
          saved={issued.saved}
          onSavedChange={(saved) => setOutcome({ ...issued, saved })}
          addressNames={name && !sameName(name, owner) ? name : null}
          // Saved: replace this page in the history, so Back on the user's
          // page never returns to a spent form. Not yet: ask first.
          onDone={() =>
            issued.saved
              ? guard.done(userHref(owner))
              : guard.leave(userHref(owner))
          }
        />
      ) : outcome?.kind === "unknown" ? (
        <OutcomeUnknown user={outcome.user} />
      ) : name ? (
        // Keyed: another target never inherits this one's fields or errors.
        <Form
          key={name}
          user={name}
          // A late answer for an earlier target still lands here: the key
          // can't be shown again, so it is never dropped.
          onIssued={(result) =>
            setOutcome({
              kind: "issued",
              issued: result,
              downloaded: false,
              saved: false,
            })
          }
          onUnknown={(user) => setOutcome({ kind: "unknown", user })}
          onBusyChange={setBusy}
          onCancel={() => guard.leave(userHref(name))}
        />
      ) : null}
      <LeaveGuardDialog
        guard={guard}
        action="Leave"
        {...(issued
          ? issued.downloaded
            ? {
                title: "Saved the password too?",
                description:
                  "You haven’t confirmed saving the .p12 and its password. Neither can be shown again: without them you would have to revoke this certificate and issue a new one.",
              }
            : {
                title: "Leave without the .p12?",
                description:
                  "It hasn’t been downloaded. The key can’t be shown again: you would have to revoke this certificate and issue a new one.",
              }
          : {
              title: "Leave while issuing?",
              description:
                "The certificate may be issued in a moment. If you leave, its key and password are lost: you would have to find and revoke it, then issue a new one.",
            })}
      />
    </div>
  )
}

function Form({
  user,
  onIssued,
  onUnknown,
  onBusyChange,
  onCancel,
}: {
  user: string
  onIssued: (issued: Issued) => void
  onUnknown: (user: string) => void
  onBusyChange: (busy: boolean) => void
  onCancel: () => void
}) {
  const [label, setLabel] = useState("")
  const [days, setDays] = useState("365")
  const [compat, setCompat] = useState<Compat>("compatible")
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)

  const labelProblem = label ? nameProblem(label) : null
  const n = Number(days)
  const daysProblem =
    !/^\d+$/.test(days) || n < 1 || n > MAX_DAYS
      ? `A whole number from 1 to ${MAX_DAYS}.`
      : null
  const show = (problem: string | null) => (touched ? problem : null)

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setTouched(true)
    if (labelProblem || daysProblem) {
      document
        .getElementById(labelProblem ? "cert-label" : "cert-days")
        ?.focus()
      return
    }
    setBusy(true)
    onBusyChange(true)
    setServerError(null)
    try {
      const result = await api.issue(user, {
        label: label || undefined,
        days: n,
        modern: compat === "modern",
      })
      toast.add({
        title: "Certificate issued",
        description: result.cert.username,
        type: "success",
      })
      onIssued(result)
    } catch (error) {
      if (error instanceof ApiError && error.outcomeUnknown) {
        onUnknown(user)
        return
      }
      setServerError(messageOf(error))
      focusFormBarStatus(form)
    } finally {
      setBusy(false)
      onBusyChange(false)
    }
  }

  const problems = [show(labelProblem), show(daysProblem)].filter(
    Boolean
  ).length
  const status = busy
    ? "Issuing…"
    : problems
      ? "Fix the marked fields."
      : "The password is shown once, on the next screen."

  return (
    <form
      onSubmit={submit}
      noValidate
      className="grid max-w-3xl min-w-0 grid-cols-1 gap-8"
    >
      <FieldGroup>
        <Field data-invalid={show(labelProblem) ? true : undefined}>
          <FieldLabel htmlFor="cert-label">
            Label{" "}
            <span className="font-normal text-muted-foreground">
              (optional)
            </span>
          </FieldLabel>
          <Input
            id="cert-label"
            className="font-mono sm:w-80"
            spellCheck={false}
            autoComplete="off"
            placeholder="The device it is for"
            value={label}
            aria-invalid={show(labelProblem) ? true : undefined}
            aria-describedby="cert-label-hint"
            onChange={(e) => setLabel(e.target.value.trim())}
          />
          {show(labelProblem) ? (
            <FieldError id="cert-label-hint">{labelProblem}</FieldError>
          ) : (
            <FieldDescription id="cert-label-hint">
              Tells this user’s certificates apart. {NAME_HINT}
            </FieldDescription>
          )}
        </Field>
        <Field data-invalid={show(daysProblem) ? true : undefined}>
          <FieldLabel htmlFor="cert-days">Valid for</FieldLabel>
          <InputGroup className="sm:w-40">
            <InputGroupInput
              id="cert-days"
              className="tabular-nums"
              inputMode="numeric"
              autoComplete="off"
              value={days}
              aria-invalid={show(daysProblem) ? true : undefined}
              aria-describedby="cert-days-hint"
              onChange={(e) => setDays(e.target.value.trim())}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupText>days</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
          {show(daysProblem) ? (
            <FieldError id="cert-days-hint">{daysProblem}</FieldError>
          ) : (
            <FieldDescription id="cert-days-hint">
              Up to {MAX_DAYS} days.
            </FieldDescription>
          )}
        </Field>
        <Field>
          <FieldLabel id="cert-compat-label">PKCS#12 format</FieldLabel>
          <SelectField
            id="cert-compat"
            labelledBy="cert-compat-label"
            aria-describedby="cert-compat-hint"
            value={compat}
            onValueChange={setCompat}
            options={COMPAT}
            className="w-full sm:w-80"
          />
          <FieldDescription id="cert-compat-hint">
            macOS and iOS can’t open the modern format yet. Pick modern only for
            devices you know accept it.
          </FieldDescription>
        </Field>
      </FieldGroup>

      <FormBar status={status} errors={serverError ? [serverError] : []}>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? <Spinner data-icon="inline-start" /> : null}
          Issue certificate
        </Button>
      </FormBar>
    </form>
  )
}

/**
 * The answer was lost: the certificate may exist, with a key nobody has.
 * No retry from here: look first, then revoke what shouldn't be live.
 */
function OutcomeUnknown({ user }: { user: string }) {
  return (
    <div className="grid max-w-3xl min-w-0 grid-cols-1 gap-6">
      <Alert variant="destructive" role="alert">
        <CircleHelpIcon aria-hidden />
        <AlertTitle>The certificate may have been issued</AlertTitle>
        <AlertDescription className="wrap-anywhere">
          The server’s answer didn’t arrive complete, so the key and password,
          if any, are lost. Check <span className="font-mono">{user}</span>’s
          certificates: revoke one you don’t recognise, then issue again from
          the user’s page.
        </AlertDescription>
      </Alert>
      <div className="flex flex-wrap gap-2">
        <LinkButton href={certsOfHref(user)} variant="default">
          Check certificates
        </LinkButton>
        <LinkButton href={userHref(user)}>Open user</LinkButton>
      </div>
    </div>
  )
}

/**
 * The one-time result: the .p12 to download and its password to copy. Leaving
 * asks until the operator confirms both are saved, not just downloaded.
 */
function IssuedPanel({
  issued,
  downloaded,
  onDownloaded,
  saved,
  onSavedChange,
  addressNames,
  onDone,
}: {
  issued: Issued
  downloaded: boolean
  onDownloaded: () => void
  saved: boolean
  onSavedChange: (saved: boolean) => void
  /** The address now names another user (this result is still theirs). */
  addressNames: string | null
  onDone: () => void
}) {
  function download() {
    if (!issued.p12) return
    saveFile(issued.filename, fromBase64(issued.p12), "application/x-pkcs12")
    onDownloaded()
  }

  return (
    <div className="grid max-w-3xl min-w-0 grid-cols-1 gap-6">
      <Alert variant="destructive">
        <TriangleAlertIcon aria-hidden />
        <AlertTitle>Shown once</AlertTitle>
        <AlertDescription>
          The key and its password are not stored anywhere. Download the .p12
          and copy the password now: once you leave this page they are gone, and
          the only fix is to revoke this certificate and issue a new one.
        </AlertDescription>
      </Alert>
      {addressNames ? (
        <Alert role="status">
          <AlertTitle>
            Still the certificate for {issued.cert.username}
          </AlertTitle>
          <AlertDescription className="wrap-anywhere">
            The address now names{" "}
            <span className="font-mono">{addressNames}</span>. Save this one
            first; the form for{" "}
            <span className="font-mono">{addressNames}</span> comes after.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid min-w-0 grid-cols-1 gap-4 surface p-4">
        <Field>
          {/* Not the button's label: its name stays "Download .p12". */}
          <FieldLabel id="issued-file-label">Certificate and key</FieldLabel>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              id="issued-file"
              onClick={download}
              aria-describedby="issued-file-label issued-filename"
            >
              {downloaded ? (
                <CheckIcon data-icon="inline-start" aria-hidden />
              ) : (
                <DownloadIcon data-icon="inline-start" aria-hidden />
              )}
              Download .p12
            </Button>
            {downloaded ? (
              <span className="text-sm text-muted-foreground" role="status">
                Downloaded. You can download it again until you leave.
              </span>
            ) : null}
          </div>
          <FieldDescription
            id="issued-filename"
            className="font-mono text-xs wrap-anywhere"
          >
            {issued.filename}
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="issued-password">Password</FieldLabel>
          <div className="min-w-0 sm:w-96">
            <SecretField
              id="issued-password"
              value={issued.password ?? ""}
              label="password"
            />
          </div>
          <FieldDescription>
            Asked for when the .p12 is imported on the device.
          </FieldDescription>
        </Field>
        <Field orientation="horizontal" className="items-start">
          <Checkbox
            id="issued-saved"
            className="mt-0.5"
            checked={saved}
            disabled={!downloaded}
            onCheckedChange={(checked) => onSavedChange(checked === true)}
            aria-describedby="issued-saved-hint"
          />
          <div className="grid gap-0.5">
            <FieldLabel htmlFor="issued-saved">
              I saved the .p12 file and its password
            </FieldLabel>
            <FieldDescription id="issued-saved-hint">
              {downloaded
                ? "Until you tick this, leaving asks first."
                : "Download the .p12 first."}
            </FieldDescription>
          </div>
        </Field>
      </div>

      <Facts
        items={[
          {
            label: "Serial",
            value: (
              <span className="font-mono text-xs" title={issued.cert.serial}>
                {shortHex(issued.cert.serial)}
              </span>
            ),
          },
          { label: "Label", value: issued.cert.label || "—" },
          {
            label: "Expires",
            value: <Time iso={issued.cert.not_after} mode="day" />,
          },
          {
            label: "Fingerprint",
            value: (
              <span
                className="font-mono text-xs"
                title={issued.cert.fingerprint}
              >
                {shortHex(issued.cert.fingerprint)}
              </span>
            ),
          },
        ]}
      />

      <div className="flex flex-wrap gap-2">
        <Button variant={saved ? "default" : "outline"} onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  )
}
