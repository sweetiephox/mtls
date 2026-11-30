import { ArrowRightIcon, type LucideIcon } from "lucide-react"

import { IntentLink } from "@/components/kit/row-link"
import { cn } from "@/lib/utils"

/**
 * THE way to navigate to another entity or section from inside a page.
 * Nothing that looks like plain text is ever clickable (DESIGN.md, "No
 * clickable text"): a link is a Button, a LinkButton, an EntityChip, a whole
 * row (RowLink), a sidebar item or a tab. ESLint forbids a bare `next/link`
 * anywhere else (eslint.config.mjs).
 *
 * The kit knows no entity kinds. A panel names its own once, with
 * `defineEntities` (e.g. in `lib/entities.ts`), and gets a typed chip:
 *
 *   export const entities = defineEntities({
 *     project: { icon: FolderIcon, href: (p: { slug: string }) => `/projects/${p.slug}`, mono: true },
 *     user: { icon: UserIcon, href: (p: { id: number }) => `/users/${p.id}` },
 *   })
 *   export const Chip = entities.Chip
 *
 *   <Chip to={{ kind: "project", slug: "billing" }}>billing</Chip>
 *   <EntityChip icon={ListIcon} href="/jobs?state=failed">Failed jobs</EntityChip>
 */

/** One entity kind: the sidebar icon of the place it opens, and its URL. */
export type EntityDef<P> = {
  icon: LucideIcon
  href: (params: P) => string
  /** Names of this kind are identifiers: drawn in the mono face. */
  mono?: boolean
}

/** `{ kind: "project", slug: "billing" }` for a registry `{ project: EntityDef<{ slug: string }> }`. */
export type EntityOf<M> = {
  [K in keyof M]: { kind: K } & M[K]
}[keyof M]

type ChipLook = {
  children: React.ReactNode
  /** Replaces the kind's icon (a status dot, say). */
  icon?: React.ReactNode
  title?: string
  /** An off / archived target: dashed and grey. */
  muted?: boolean
  mono?: boolean
  /** Extra muted text right after the name inside the pill (a count, "off"); never cut (the name is). */
  trailing?: React.ReactNode
  /** Runs before navigating (mark a notification read). */
  onClick?: () => void
  "aria-label"?: string
  className?: string
}

/**
 * A link to another entity: a bordered pill (`h-6`, `rounded-md`, `text-xs`)
 * with the entity's icon, its name, and a trailing arrow. Same look everywhere:
 * table cells, prose, cards, toasts, empty states. One line, always 24px: a
 * long name is cut, never wrapped, and the tooltip carries the whole of it.
 */
export function EntityChip({
  children,
  href,
  icon,
  title,
  muted = false,
  mono = false,
  trailing,
  onClick,
  "aria-label": ariaLabel,
  className,
}: Omit<ChipLook, "icon"> & {
  href: string
  /** The kind's icon, or a node that replaces it. */
  icon: LucideIcon | React.ReactNode
}) {
  const fullTitle =
    title ??
    (typeof children === "string"
      ? typeof trailing === "string" || typeof trailing === "number"
        ? `${children} ${trailing}`
        : children
      : undefined)
  const Icon = isComponent(icon) ? icon : null
  return (
    // Prefetches on hover or focus, not on sight: chips fill polled tables.
    <IntentLink
      href={href}
      title={fullTitle}
      aria-label={ariaLabel}
      onClick={onClick}
      data-slot="entity-chip"
      className={cn(
        "group/chip inline-flex h-6 w-fit max-w-full min-w-0 items-center gap-1 rounded-md border border-border bg-background px-1.5 align-middle text-xs leading-4 font-normal whitespace-nowrap text-foreground no-underline transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        muted && "border-dashed text-muted-foreground",
        className
      )}
    >
      {Icon ? (
        <Icon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
      ) : (
        (icon as React.ReactNode)
      )}
      <span
        // A mono name is an identifier: page translation must not touch it.
        translate={mono ? "no" : undefined}
        className={cn(
          // Any <wbr> in the name is switched off: a chip is one line.
          "min-w-0 truncate [&_wbr]:hidden",
          mono && "font-mono"
        )}
      >
        {children}
      </span>
      {trailing ? (
        <span className="shrink-0 font-sans text-muted-foreground tabular-nums">
          {trailing}
        </span>
      ) : null}
      <ArrowRightIcon
        className="size-3 shrink-0 text-muted-foreground transition-colors group-hover/chip:text-foreground"
        aria-hidden
      />
    </IntentLink>
  )
}

function isComponent(value: unknown): value is LucideIcon {
  // Lucide icons are forwardRef objects; plain function components work too.
  return (
    typeof value === "function" ||
    (typeof value === "object" &&
      value !== null &&
      "$$typeof" in value &&
      "render" in value)
  )
}

/**
 * The panel's entity registry: `hrefFor`, `iconFor` and a `Chip` typed by
 * the kinds it defines. Call once at module level.
 */
export function defineEntities<M extends Record<string, object>>(defs: {
  [K in keyof M]: EntityDef<M[K]>
}) {
  function hrefFor<K extends keyof M>(entity: { kind: K } & M[K]): string {
    return defs[entity.kind].href(entity)
  }
  function iconFor(kind: keyof M): LucideIcon {
    return defs[kind].icon
  }
  function Chip<K extends keyof M>({
    to,
    icon,
    mono,
    ...look
  }: ChipLook & { to: { kind: K } & M[K] }) {
    const def = defs[to.kind]
    return (
      <EntityChip
        {...look}
        href={hrefFor(to)}
        icon={icon ?? def.icon}
        mono={mono ?? def.mono ?? false}
      />
    )
  }
  return { defs, hrefFor, iconFor, Chip }
}
