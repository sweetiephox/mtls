import {
  DEFINITION,
  DEFINITION_LABEL,
  DEFINITION_VALUE,
} from "@/components/kit/definition"
import { cn } from "@/lib/utils"

export type Fact = {
  label: string
  value: React.ReactNode
  /** One muted line under the value. */
  hint?: React.ReactNode
}

/**
 * The facts strip of a detail page (fired · started · ended · runtime ·
 * items): hairline-divided cells, `surface-divided`. Wraps to 2 columns on
 * phones, 3 on tablets, one row from lg.
 *
 *   <Facts items={[{ label: "Fired", value: <Time iso={run.fired_at} /> }, …]} />
 */
export function Facts({
  items,
  className,
}: {
  items: Fact[]
  className?: string
}) {
  const n = items.length
  // Never an empty slot (it would show the hairline colour as a slab): four
  // facts go 2 × 2 from sm, and the last cell spans whatever its row has left.
  const smCols = n === 4 ? 2 : 3
  const lastSpan = cn(
    n % 2 === 1 && "max-sm:col-span-2",
    smCols === 3 && n % 3 === 1 && "sm:max-lg:col-span-3",
    smCols === 3 && n % 3 === 2 && "sm:max-lg:col-span-2"
  )
  return (
    <dl
      data-badge-size="regular"
      className={cn(
        "surface-divided grid-cols-2 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none",
        smCols === 2 ? "sm:grid-cols-2" : "sm:grid-cols-3",
        "*:bg-card *:px-4 *:py-3",
        className
      )}
    >
      {items.map((fact, index) => (
        <div
          key={fact.label}
          className={cn(
            DEFINITION,
            "self-stretch",
            index === n - 1 && lastSpan
          )}
        >
          <dt className={DEFINITION_LABEL}>{fact.label}</dt>
          {/* Text truncates (full text in its own title); chips and other
              nodes wrap, so their focus rings are never clipped. */}
          <dd
            className={cn(
              DEFINITION_VALUE,
              "font-medium tabular-nums",
              typeof fact.value === "string" || typeof fact.value === "number"
                ? "truncate"
                : "flex flex-wrap items-center gap-1"
            )}
            title={typeof fact.value === "string" ? fact.value : undefined}
          >
            {fact.value}
          </dd>
          {fact.hint ? (
            <dd className="text-xs text-muted-foreground">{fact.hint}</dd>
          ) : null}
        </div>
      ))}
    </dl>
  )
}
