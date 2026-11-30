"use client"

import { useState } from "react"
import { PlusIcon, XIcon } from "lucide-react"

import { Tag } from "@/components/kit/tag"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { hasName, nameProblem } from "@/lib/names"

/**
 * The groups once the text still in the input is taken in: a valid new name
 * is added, a name already listed (ignoring case) changes nothing, blank text
 * is nothing; anything else is a `problem` and `groups` is left as it was.
 * Forms run this on submit, so typed text is never dropped silently.
 */
export function withPending(
  groups: readonly string[],
  pending: string
): { groups: string[]; problem: string | null } {
  const name = pending.trim()
  if (!name) return { groups: [...groups], problem: null }
  const problem = nameProblem(name)
  if (problem) return { groups: [...groups], problem }
  if (hasName(groups, name)) return { groups: [...groups], problem: null }
  return { groups: [...groups, name], problem: null }
}

/**
 * A list of group names: the current ones as tags with a remove button each,
 * and an input that adds one (Enter or the Add button). Names follow the
 * backend's rule, checked here too; duplicates are refused ignoring case.
 *
 * The text in the input belongs to the caller (`pending`), so it counts as an
 * unsaved edit and a submit can take it in (`withPending`). `showProblem`
 * shows what's wrong with it after a submit tried. `locked` names can't be
 * removed (root's sudo); the caller says why, and `lockedHint` names it on
 * the tag.
 */
export function GroupsInput({
  id,
  value,
  onChange,
  pending,
  onPendingChange,
  showProblem = false,
  label,
  locked = [],
  lockedHint,
  disabled,
  describedBy,
}: {
  id: string
  value: readonly string[]
  onChange: (groups: string[]) => void
  pending: string
  onPendingChange: (text: string) => void
  showProblem?: boolean
  /** The input's accessible name, when no <label> points at it. */
  label?: string
  locked?: readonly string[]
  lockedHint?: string
  disabled?: boolean
  describedBy?: string
}) {
  const [tried, setTried] = useState(false)
  const name = pending.trim()
  const problem = !name
    ? null
    : (nameProblem(name) ??
      (hasName(value, name) ? "Already in the list." : null))
  const shown = (tried || showProblem) && problem ? problem : null

  function add() {
    if (!name) return
    setTried(true)
    if (problem) return
    onChange([...value, name])
    onPendingChange("")
    setTried(false)
  }

  const errorId = `${id}-error`
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      <ul
        className="flex min-h-6 min-w-0 flex-wrap items-center gap-1"
        aria-label="Groups"
      >
        {value.length ? (
          value.map((group) => {
            const isLocked = hasName(locked, group)
            return (
              <li key={group} className="max-w-full min-w-0">
                <Tag
                  mono
                  // A 64-character name wraps inside the tag instead of
                  // pushing its remove button off a phone screen.
                  className="h-auto min-h-(--tag-h) max-w-full gap-1 py-0.5 pr-1 leading-tight whitespace-normal"
                  title={isLocked ? lockedHint : undefined}
                >
                  <span className="min-w-0 wrap-anywhere">{group}</span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="-mr-1 size-5 shrink-0"
                    aria-label={`Remove ${group}`}
                    disabled={disabled || isLocked}
                    onClick={() => onChange(value.filter((g) => g !== group))}
                  >
                    <XIcon aria-hidden />
                  </Button>
                </Tag>
              </li>
            )
          })
        ) : (
          <li className="text-sm text-muted-foreground">No groups.</li>
        )}
      </ul>
      <div className="flex min-w-0 gap-2 sm:w-80">
        <Input
          id={id}
          className="min-w-0 flex-1 font-mono"
          spellCheck={false}
          autoComplete="off"
          placeholder="Group name"
          aria-label={label}
          value={pending}
          disabled={disabled}
          aria-invalid={shown ? true : undefined}
          aria-describedby={
            [shown ? errorId : null, describedBy].filter(Boolean).join(" ") ||
            undefined
          }
          onChange={(e) => {
            onPendingChange(e.target.value)
            setTried(false)
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              add()
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          className="shrink-0"
          disabled={disabled || !name}
          onClick={add}
        >
          <PlusIcon data-icon="inline-start" aria-hidden />
          Add
        </Button>
      </div>
      {shown ? (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {shown}
        </p>
      ) : null}
    </div>
  )
}
