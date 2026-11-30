import type { BadgeSize } from "@/components/kit/status-badge"
import { cn } from "@/lib/utils"

/** The tag shape (Tag, and any tenant/region badge a panel adds) (sized by `--tag-*`, DESIGN.md §6). */
export const TAG_CLASS =
  "inline-flex h-(--tag-h) shrink-0 items-center gap-0.5 rounded-sm px-(--tag-px) text-(length:--tag-text) leading-none font-medium whitespace-nowrap [&_svg]:size-(--tag-icon) [&_svg]:shrink-0"

/**
 * The one small tag (DESIGN.md §6). Compact in rows
 * (`h-5`, 11px: the compact pill's height), regular off rows (`h-6`, 13px:
 * the regular pill's height; page headers, dialog titles, save bars,
 * definition lists): the place picks the size, `size` overrides it. Never a link,
 * never a status colour.
 *
 * - `fill` (default): a descriptive word (a type, a plan, an environment,
 *   a kind). `bg-muted` with `text-foreground/70` so 11px text keeps
 *   ≥ 4.5:1 contrast in light mode.
 * - `dashed`: "not the normal case" (off, expired, removed, not judged).
 */
export function Tag({
  children,
  variant = "fill",
  mono = false,
  title,
  size,
  className,
}: {
  children: React.ReactNode
  size?: BadgeSize
  variant?: "fill" | "dashed"
  mono?: boolean
  title?: string
  className?: string
}) {
  return (
    <span
      title={title}
      data-slot="tag"
      data-badge-size={size}
      className={cn(
        TAG_CLASS,
        variant === "fill"
          ? "bg-muted text-foreground/70"
          : "border border-dashed border-foreground/25 text-muted-foreground",
        mono && "font-mono",
        className
      )}
    >
      {children}
    </span>
  )
}
