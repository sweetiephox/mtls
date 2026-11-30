import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleHelpIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * Five tones cover every status vocabulary in the panels so far. A project
 * maps its own states onto them once (see `defineStatuses`), so "failed" in
 * one panel and "firing" in another wear the same colour.
 */
export type Tone = "ok" | "warn" | "danger" | "info" | "neutral"

export const TONE_CLASS: Record<Tone, string> = {
  ok: "border-ok/25 bg-ok-bg text-ok-fg",
  warn: "border-warn/30 bg-warn-bg text-warn-fg",
  danger: "border-destructive/25 bg-danger-bg text-danger-fg",
  info: "border-info/25 bg-info-bg text-info-fg",
  neutral: "border-border bg-muted text-muted-foreground",
}

export const TONE_DOT: Record<Tone, string> = {
  ok: "bg-ok",
  warn: "bg-warn",
  danger: "bg-destructive",
  info: "bg-info",
  neutral: "bg-muted-foreground/50",
}

const TONE_ICON: Record<Tone, LucideIcon> = {
  ok: CircleCheckIcon,
  warn: TriangleAlertIcon,
  danger: OctagonXIcon,
  info: InfoIcon,
  neutral: CircleDashedIcon,
}

export type StatusLook = {
  tone: Tone
  label: string
  /** Override the tone’s default icon. */
  icon?: LucideIcon
  /** In-progress states spin. Colour alone never carries meaning. */
  busy?: boolean
}

/**
 * Declare a project’s status vocabulary once:
 *
 *   const RUN = defineStatuses({
 *     complete: { tone: "ok", label: "complete" },
 *     running:  { tone: "info", label: "running", busy: true },
 *     zombie:   { tone: "danger", label: "zombie" },
 *   })
 *   <StatusBadge look={RUN.zombie} />
 */
export function defineStatuses<K extends string>(
  map: Record<K, StatusLook>
): Record<K, StatusLook> {
  return map
}

export const UNKNOWN_STATUS: StatusLook = {
  tone: "neutral",
  label: "unknown",
  icon: CircleHelpIcon,
}

/**
 * Look up whatever string the backend sent. Anything not in the map is
 * UNKNOWN_STATUS, so a new backend state never breaks a row.
 */
export function statusOf<K extends string>(
  map: Record<K, StatusLook>,
  value: string | null | undefined
): StatusLook {
  return value && Object.hasOwn(map, value) ? map[value as K] : UNKNOWN_STATUS
}

/**
 * Badge size (DESIGN.md §6 Badges). Omit it: the badge takes its place's
 * size (`data-badge-size` on an ancestor; compact in rows, regular in page
 * headers, definition lists, card and section headers). Pass it only to
 * override that.
 */
export type BadgeSize = "compact" | "regular"

/** The pill shape every status / level / verdict badge shares. */
export const PILL_CLASS =
  "inline-flex h-(--pill-h) w-fit shrink-0 items-center gap-1 rounded-4xl border px-(--pill-px) text-(length:--pill-text) leading-(--pill-leading) font-medium whitespace-nowrap"

export function StatusBadge({
  look,
  children,
  className,
  title,
  size,
}: {
  look: StatusLook
  size?: BadgeSize
  /** Replaces the label, e.g. a count. Pass `title` so it still reads aloud. */
  children?: React.ReactNode
  className?: string
  title?: string
}) {
  const Icon = look.busy ? Loader2Icon : (look.icon ?? TONE_ICON[look.tone])
  return (
    <span
      data-slot="badge"
      data-badge-size={size}
      title={title}
      className={cn(PILL_CLASS, TONE_CLASS[look.tone], className)}
    >
      <Icon
        className={cn(
          "size-(--pill-icon) shrink-0",
          look.busy && "animate-spin"
        )}
        aria-hidden
      />
      {title ? (
        <>
          <span aria-hidden>{children ?? look.label}</span>
          <span className="sr-only">{title}</span>
        </>
      ) : (
        (children ?? look.label)
      )}
    </span>
  )
}

/** The quiet form for dense tables: a dot and a word, no fill. */
export function StatusDot({
  look,
  className,
}: {
  look: StatusLook
  className?: string
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs whitespace-nowrap",
        className
      )}
    >
      <span
        className={cn(
          "size-2 shrink-0 rounded-full",
          TONE_DOT[look.tone],
          look.busy && "animate-pulse"
        )}
        aria-hidden
      />
      {look.label}
    </span>
  )
}
