"use client"

import { useState } from "react"

import { FormBar, focusFormBarStatus } from "@/components/kit/form-bar"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/kit/leave-guard"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { GroupsInput, withPending } from "@/components/mtls/groups-input"
import { userHref } from "@/lib/entities"
import { api, messageOf } from "@/lib/mtls-api"
import { NAME_HINT, nameProblem } from "@/lib/names"

/** Name and groups; then straight to the new user's page to issue a certificate. */
export function NewUserForm() {
  const [name, setName] = useState("")
  const [groups, setGroups] = useState<string[]>([])
  // Typed into the groups box but not added yet: part of the form all the same.
  const [pendingGroup, setPendingGroup] = useState("")
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)

  const dirty = name !== "" || groups.length > 0 || pendingGroup.trim() !== ""
  // Kept on while the create runs: leaving then asks.
  const guard = useLeaveGuard(dirty || busy)
  const problem = nameProblem(name)
  const shownProblem = touched ? problem : null
  const resolved = withPending(groups, pendingGroup)
  const groupProblem = touched ? resolved.problem : null

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setTouched(true)
    if (problem || resolved.problem) {
      document.getElementById(problem ? "user-name" : "user-groups")?.focus()
      return
    }
    // A group still in the box is taken in, never dropped.
    setGroups(resolved.groups)
    setPendingGroup("")
    setBusy(true)
    setServerError(null)
    try {
      const user = await api.createUser(name, resolved.groups)
      toast.add({
        title: "User created",
        description: user.name,
        type: "success",
      })
      guard.done(userHref(user.name))
    } catch (error) {
      setServerError(messageOf(error))
      focusFormBarStatus(form)
    } finally {
      setBusy(false)
    }
  }

  const status = busy
    ? "Creating…"
    : shownProblem || groupProblem
      ? shownProblem && groupProblem
        ? "Fix the name and the group."
        : shownProblem
          ? "Fix the name."
          : "Fix the group, or clear it."
      : "A user can hold any number of certificates."

  return (
    <form
      onSubmit={submit}
      noValidate
      className="grid max-w-3xl min-w-0 grid-cols-1 gap-8"
    >
      <FieldGroup>
        <Field data-invalid={shownProblem ? true : undefined}>
          <FieldLabel htmlFor="user-name">Name</FieldLabel>
          <Input
            id="user-name"
            className="font-mono sm:w-80"
            spellCheck={false}
            autoComplete="off"
            autoFocus
            value={name}
            aria-invalid={shownProblem ? true : undefined}
            aria-describedby="user-name-hint"
            onBlur={() => name && setTouched(true)}
            onChange={(e) => {
              setName(e.target.value.trim())
              setServerError(null)
            }}
          />
          {shownProblem ? (
            <FieldError id="user-name-hint">{shownProblem}</FieldError>
          ) : (
            <FieldDescription id="user-name-hint">
              {NAME_HINT} It can’t be changed later.
            </FieldDescription>
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor="user-groups">
            Groups{" "}
            <span className="font-normal text-muted-foreground">
              (optional)
            </span>
          </FieldLabel>
          <GroupsInput
            id="user-groups"
            value={groups}
            onChange={setGroups}
            pending={pendingGroup}
            onPendingChange={setPendingGroup}
            showProblem={touched}
            disabled={busy}
            describedBy="user-groups-hint"
          />
          <FieldDescription id="user-groups-hint">
            Sites name the groups they let in. Members of sudo administer this
            panel.
          </FieldDescription>
        </Field>
      </FieldGroup>

      <FormBar status={status} errors={serverError ? [serverError] : []}>
        <Button
          type="button"
          variant="outline"
          onClick={() => guard.leave("/users")}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? <Spinner data-icon="inline-start" /> : null}
          Create user
        </Button>
      </FormBar>
      <LeaveGuardDialog
        guard={guard}
        description={
          busy
            ? "The user is being created. If you leave now, check the user list before trying again."
            : undefined
        }
      />
    </form>
  )
}
