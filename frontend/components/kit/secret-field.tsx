"use client"

import { useState } from "react"
import { EyeIcon, EyeOffIcon } from "lucide-react"

import { CopyButton } from "@/components/kit/copy-button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"

/** What a hidden secret shows: one dot per character, at most 24. */
const MASK = "•"
const maskOf = (value: string) =>
  MASK.repeat(Math.min(24, Math.max(8, value.length)))

/**
 * A read-only secret (API token, webhook secret): masked by default, with
 * reveal and copy. Regenerating goes through <ConfirmDialog>, next to it.
 *
 * Never a `type="password"` input: password managers offer to save one, and
 * would store the token as a login for this site. It is a text input that
 * shows dots while hidden (the secret is not in the DOM until revealed, so
 * neither a manager nor a selection picks it up; Copy copies the real value),
 * with every manager's opt-out (`autocomplete="off"`, `data-1p-ignore`,
 * `data-lpignore`, `data-bwignore`, `data-form-type="other"`).
 */
export function SecretField({
  id,
  value,
  label,
}: {
  id: string
  value: string
  /** What the secret is, for the buttons' accessible names. */
  label: string
}) {
  const [shown, setShown] = useState(false)
  return (
    <InputGroup>
      <InputGroupInput
        id={id}
        readOnly
        aria-label={label}
        type="text"
        value={shown ? value : maskOf(value)}
        spellCheck={false}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        data-1p-ignore=""
        data-lpignore="true"
        data-bwignore=""
        data-form-type="other"
        data-masked={shown ? undefined : ""}
        className="font-mono"
        onFocus={(event) => event.currentTarget.select()}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          size="icon-xs"
          aria-label={shown ? `Hide ${label}` : `Show ${label}`}
          aria-pressed={shown}
          onClick={() => setShown((value) => !value)}
        >
          {shown ? <EyeOffIcon aria-hidden /> : <EyeIcon aria-hidden />}
        </InputGroupButton>
        <CopyButton value={value} label={label} size="icon-xs" />
      </InputGroupAddon>
    </InputGroup>
  )
}
