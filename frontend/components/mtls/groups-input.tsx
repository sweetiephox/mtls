"use client"

import { useState } from "react"
import { PlusIcon, XIcon } from "lucide-react"

import { Tag } from "@/components/kit/tag"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { hasName, nameProblem } from "@/lib/names"

/**
 * A list of group names: the current ones as tags with a remove button each,
 * and an input that adds one (Enter or the Add button). Names follow the
 * backend's rule, checked here too; duplicates are refused ignoring case.
 * `locked` names can't be removed (root's sudo); the caller says why, and
 * `lockedHint` names it on the tag.
 */
export function GroupsInput({
  id,
  value,
  onChange,
  locked = [],
  lockedHint,
  disabled,
  describedBy,
}: {
  id: string
  value: readonly string[]
  onChange: (groups: string[]) => void
  locked?: readonly string[]
  lockedHint?: string
  disabled?: boolean
  describedBy?: string
}) {
  const [text, setText] = useState("")
  const [error, setError] = useState<string | null>(null)

  function add() {
    const name = text.trim()
    if (!name) return
    const problem = nameProblem(name)
    if (problem) return setError(problem)
    if (hasName(value, name)) return setError("Already in the list.")
    onChange([...value, name])
    setText("")
    setError(null)
  }

  const errorId = `${id}-error`
  return (
    <div className="grid gap-2">
      <ul
        className="flex min-h-6 flex-wrap items-center gap-1"
        aria-label="Groups"
      >
        {value.length ? (
          value.map((group) => {
            const isLocked = hasName(locked, group)
            const remove = (
              <Button
                variant="ghost"
                size="icon-xs"
                className="-mr-1 size-5"
                aria-label={`Remove ${group}`}
                disabled={disabled || isLocked}
                onClick={() => onChange(value.filter((g) => g !== group))}
              >
                <XIcon aria-hidden />
              </Button>
            )
            return (
              <li key={group}>
                <Tag
                  mono
                  className="gap-1 pr-1"
                  title={isLocked ? lockedHint : undefined}
                >
                  {group}
                  {remove}
                </Tag>
              </li>
            )
          })
        ) : (
          <li className="text-sm text-muted-foreground">No groups.</li>
        )}
      </ul>
      <div className="flex gap-2 sm:w-80">
        <Input
          id={id}
          className="font-mono"
          spellCheck={false}
          autoComplete="off"
          placeholder="Group name"
          value={text}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            [error ? errorId : null, describedBy].filter(Boolean).join(" ") ||
            undefined
          }
          onChange={(e) => {
            setText(e.target.value)
            setError(null)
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
          disabled={disabled || !text.trim()}
          onClick={add}
        >
          <PlusIcon data-icon="inline-start" aria-hidden />
          Add
        </Button>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
