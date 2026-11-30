"use client"

import { useState } from "react"
import { useSearchParams } from "next/navigation"
import { CheckIcon, DownloadIcon, TriangleAlertIcon } from "lucide-react"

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
import { api, messageOf, type Issued } from "@/lib/mtls-api"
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

/** /users/issue?name=…: a new certificate, its key made on the server and shown once. */
export function IssueForm() {
  const name = useSearchParams().get("name") ?? ""
  const [issued, setIssued] = useState<Issued | null>(null)

  return (
    <div className="grid gap-8">
      <PageHeader
        back={{
          href: name ? userHref(name) : "/users",
          label: name || "Users",
        }}
        title="Issue certificate"
        description={
          name ? (
            <>
              For <span className="font-mono">{name}</span>. The private key is
              made here, packed into a password-protected .p12 and not kept.
            </>
          ) : (
            "No user was named in the address."
          )
        }
      />
      {!name ? null : issued ? (
        <IssuedPanel user={name} issued={issued} />
      ) : (
        <Form user={name} onIssued={setIssued} />
      )}
    </div>
  )
}

function Form({
  user,
  onIssued,
}: {
  user: string
  onIssued: (issued: Issued) => void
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
    setServerError(null)
    try {
      const result = await api.issue(user, {
        label: label || undefined,
        days: n,
        modern: compat === "modern",
      })
      toast.add({
        title: "Certificate issued",
        description: user,
        type: "success",
      })
      onIssued(result)
    } catch (error) {
      setServerError(messageOf(error))
      focusFormBarStatus(form)
    } finally {
      setBusy(false)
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
    <form onSubmit={submit} noValidate className="grid max-w-3xl gap-8">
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
        <LinkButton href={userHref(user)}>Cancel</LinkButton>
        <Button type="submit" disabled={busy}>
          {busy ? <Spinner data-icon="inline-start" /> : null}
          Issue certificate
        </Button>
      </FormBar>
    </form>
  )
}

/** The one-time result: the .p12 to download and its password to copy. */
function IssuedPanel({ user, issued }: { user: string; issued: Issued }) {
  const [downloaded, setDownloaded] = useState(false)
  // Leaving before the download loses the key for good: ask first.
  const guard = useLeaveGuard(Boolean(issued.p12) && !downloaded)

  function download() {
    if (!issued.p12) return
    saveFile(issued.filename, fromBase64(issued.p12), "application/x-pkcs12")
    setDownloaded(true)
  }

  return (
    <div className="grid max-w-3xl gap-6">
      <Alert variant="destructive">
        <TriangleAlertIcon aria-hidden />
        <AlertTitle>Shown once</AlertTitle>
        <AlertDescription>
          The key and its password are not stored anywhere. Download the .p12
          and copy the password now: once you leave this page they are gone, and
          the only fix is to revoke this certificate and issue a new one.
        </AlertDescription>
      </Alert>

      {issued.p12 ? (
        <div className="grid gap-4 surface p-4">
          <Field>
            <FieldLabel htmlFor="issued-file">Certificate and key</FieldLabel>
            <div className="flex flex-wrap items-center gap-2">
              <Button id="issued-file" onClick={download}>
                {downloaded ? (
                  <CheckIcon data-icon="inline-start" aria-hidden />
                ) : (
                  <DownloadIcon data-icon="inline-start" aria-hidden />
                )}
                Download {issued.filename}
              </Button>
              {downloaded ? (
                <span className="text-sm text-muted-foreground" role="status">
                  Downloaded. You can download it again until you leave.
                </span>
              ) : null}
            </div>
          </Field>
          {issued.password ? (
            <Field>
              <FieldLabel htmlFor="issued-password">Password</FieldLabel>
              <div className="sm:w-96">
                <SecretField
                  id="issued-password"
                  value={issued.password}
                  label="password"
                />
              </div>
              <FieldDescription>
                Asked for when the .p12 is imported on the device.
              </FieldDescription>
            </Field>
          ) : null}
        </div>
      ) : null}

      <Facts
        items={[
          {
            label: "Serial",
            value: (
              <span className="font-mono text-xs">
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
              <span className="font-mono text-xs">
                {shortHex(issued.cert.fingerprint)}
              </span>
            ),
          },
        ]}
      />

      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          // Downloaded: replace this page in the history, so Back on the
          // user's page never returns to a spent form. Not yet: ask first.
          onClick={() =>
            downloaded || !issued.p12
              ? guard.done(userHref(user))
              : guard.leave(userHref(user))
          }
        >
          Done
        </Button>
      </div>
      <LeaveGuardDialog
        guard={guard}
        title="Leave without the .p12?"
        description="It hasn’t been downloaded. The key can’t be shown again: you would have to revoke this certificate and issue a new one."
        action="Leave"
      />
    </div>
  )
}
