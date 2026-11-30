"use client"

import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"

export type SelectFieldOption<V extends string = string> = {
  value: V
  /** What the item and the trigger show. */
  label: React.ReactNode
  /** Plain text for the trigger and the accessible name when `label` is rich. */
  text?: string
  /** Muted text at the item's end ("3 items"); never on the trigger. */
  hint?: React.ReactNode
  disabled?: boolean
  /** Draw a rule above this option. */
  separator?: boolean
}

/**
 * THE single-value dropdown (DESIGN.md §6 Dropdowns): a Base UI Select, never
 * a native `<select>` (its menu is the OS's and differs per browser). Same
 * trigger as every control of its density (`size` default `h-8`, `sm` `h-7`),
 * the shared popup surface (`rounded-lg` popover, `p-1`, `min-h-8` items,
 * check mark on the right), keyboard (↑/↓, type-ahead, Enter, Esc) and a
 * portal, so it works inside sheets and dialogs. Label it with a `<label
 * htmlFor={id}>`, `labelledBy` or `aria-label`.
 *
 *   <SelectField id="version" value={String(version)}
 *     onValueChange={(v) => setVersion(Number(v))}
 *     options={versions.map((v) => ({ value: String(v.version), label: `v${v.version} ${v.state}` }))} />
 *
 * A pick from more than 15 is a search (`SearchSelect`); several values or
 * facet counts in a filter bar: `MultiSelect`.
 */
export function SelectField<V extends string = string>({
  id,
  value,
  onValueChange,
  options,
  placeholder,
  size = "default",
  labelledBy,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
  disabled,
  name,
  mono = false,
  className,
  popupClassName,
}: {
  id?: string
  /** `null` shows the placeholder. */
  value: V | null
  onValueChange: (value: V) => void
  options: readonly SelectFieldOption<V>[]
  placeholder?: string
  /** `default` h-8 (forms, filter bars), `sm` h-7 (dense rows, popovers). */
  size?: "default" | "sm"
  labelledBy?: string
  "aria-label"?: string
  "aria-describedby"?: string
  "aria-invalid"?: boolean
  disabled?: boolean
  name?: string
  /** Mono values (versions, keys): trigger and items. */
  mono?: boolean
  /** On the trigger: its width (`w-full`, `w-28`). */
  className?: string
  popupClassName?: string
}) {
  const textOf = (option: SelectFieldOption<V> | undefined) =>
    option
      ? (option.text ??
        (typeof option.label === "string" ? option.label : option.value))
      : ""
  const current = options.find((o) => o.value === value)
  return (
    <Select<V>
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next)
      }}
      disabled={disabled}
      name={name}
      items={options.map((o) => ({ value: o.value, label: textOf(o) }))}
    >
      <SelectTrigger
        id={id}
        size={size}
        aria-labelledby={labelledBy}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        title={current ? textOf(current) : undefined}
        className={cn("min-w-0", mono && "font-mono", className)}
      >
        <SelectValue className="min-w-0">
          <span className={cn("truncate", !current && "text-muted-foreground")}>
            {current ? current.label : (placeholder ?? "")}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        align="start"
        // As wide as the longest option, never narrower than the trigger.
        className={cn(
          "w-max max-w-[min(30rem,calc(100vw-2rem))] min-w-(--anchor-width)",
          popupClassName
        )}
      >
        {options.map((option) => [
          option.separator ? (
            <SelectSeparator key={`${option.value}-rule`} />
          ) : null,
          <SelectItem
            key={option.value}
            value={option.value}
            label={textOf(option)}
            disabled={option.disabled}
            className={cn(mono && "font-mono text-xs")}
          >
            <span className="flex w-full items-center justify-between gap-3">
              <span className="break-words">{option.label}</span>
              {option.hint !== undefined ? (
                <span className="font-sans text-xs text-muted-foreground tabular-nums">
                  {option.hint}
                </span>
              ) : null}
            </span>
          </SelectItem>,
        ])}
      </SelectContent>
    </Select>
  )
}
