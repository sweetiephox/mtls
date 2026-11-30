/**
 * The kit's one formatter for numbers, sizes, durations and times. Every
 * screen formats through it, so a panel has one thousands separator, one
 * duration shape and one way of writing a timestamp.
 *
 * - Missing is "—": every helper returns DASH for null, undefined and NaN,
 *   so "unknown" never renders as zero or as "NaN". Minus is U+2212.
 * - Numbers follow `kitConfig.numbers` (kit.config.ts): the locale and the
 *   thousands separator. Default en-US: `2,870`.
 * - Time is UTC, always with its date in tables: `3 Nov 09:05`. Every
 *   relative helper takes `now` (a snapshot from the server or a ticking
 *   clock), so server and client render the same text during hydration.
 */

import { kitConfig, type KitConfig } from "@/kit.config"

export const DASH = "—"

type Maybe<T> = T | null | undefined
type NumberConfig = KitConfig["numbers"]

const missing = (value: Maybe<number>): value is null | undefined =>
  value === null || value === undefined || Number.isNaN(value)

const infinity = (value: number) => (value > 0 ? "∞" : "−∞")

/**
 * The formatter under every number helper: the configured locale, its
 * grouping (or the configured separator), U+2212 for minus, and never "-0".
 * Pass `numbers` to format for a config other than the panel's (tests).
 */
export function formatNumber(
  value: number,
  options: Intl.NumberFormatOptions = {},
  numbers: NumberConfig = kitConfig.numbers
): string {
  const parts = new Intl.NumberFormat(numbers.locale, options).formatToParts(
    value
  )
  const negative = parts.some((p) => p.type === "minusSign")
  const text = parts
    .map((p) =>
      p.type === "minusSign"
        ? "−"
        : p.type === "group" && numbers.groupSeparator !== null
          ? numbers.groupSeparator
          : p.value
    )
    .join("")
  // A tiny negative that rounds to zero is zero, not "−0".
  return negative && /^−?[0\D]*$/.test(text) ? text.replace("−", "") : text
}

/** 2870 → "2,870" (en-US); 0.5 → "0.5"; at most `maxPlaces` decimals. */
export function num(value: Maybe<number>, maxPlaces = 2): string {
  if (missing(value)) return DASH
  if (!Number.isFinite(value)) return infinity(value)
  return formatNumber(value, { maximumFractionDigits: maxPlaces })
}

/** Exactly `places` decimals: 0.5 → "0.5", 2 → "2.0". */
export function decimal(value: Maybe<number>, places = 1): string {
  if (missing(value)) return DASH
  if (!Number.isFinite(value)) return infinity(value)
  return formatNumber(value, {
    minimumFractionDigits: places,
    maximumFractionDigits: places,
  })
}

/** A ratio (0.42), not a percentage (42): "42.0%". */
export function percent(ratio: Maybe<number>, places = 1): string {
  if (missing(ratio) || !Number.isFinite(ratio)) return DASH
  return `${decimal(ratio * 100, places)}%`
}

/** 0.123 → "0.12×": a ratio read as "times the usual". */
export function ratio(value: Maybe<number>, places = 2): string {
  if (missing(value)) return DASH
  if (!Number.isFinite(value)) return "∞×"
  return `${decimal(value, places)}×`
}

/** 1 234 567 → "1.2M". For stat cells whose exact figure is in a tooltip. */
export function compact(value: Maybe<number>): string {
  if (missing(value)) return DASH
  if (!Number.isFinite(value)) return infinity(value)
  return formatNumber(value, {
    notation: "compact",
    maximumFractionDigits: 1,
  })
}

/** The no-break space between a number and its unit: "111 ms" never wraps. */
export const NBSP = "\u00a0"

/**
 * A number with its unit, joined by a no-break space so the two never split
 * across lines or axis ticks: withUnit(111, "ms") → "111 ms",
 * withUnit(1240.5, "Mbit/s") → "1,240.5 Mbit/s". Missing → "—".
 */
export function withUnit(
  value: Maybe<number>,
  unit: string,
  maxPlaces = 2
): string {
  if (missing(value)) return DASH
  return `${num(value, maxPlaces)}${NBSP}${unit}`
}

/**
 * Money, always two decimals so a column of amounts lines up:
 * money(1240.5) → "€1,240.50", money(310) → "€310.00". The currency is an
 * ISO 4217 code (default EUR); the symbol and its side come from the locale.
 */
export function money(value: Maybe<number>, currency = "EUR"): string {
  if (missing(value)) return DASH
  if (!Number.isFinite(value)) return infinity(value)
  return formatNumber(value, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

/** A count in a sentence: plural(3, "series", "series") → "3 series". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${num(n)} ${n === 1 ? one : many}`
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"]

/** 1536 → "1.5 KB" (binary units, one decimal under 100; a no-break space). */
export function bytes(value: Maybe<number>): string {
  if (missing(value) || !Number.isFinite(value)) return DASH
  const sign = value < 0 ? "−" : ""
  let size = Math.abs(value)
  let unit = 0
  while (size >= 1024 && unit < BYTE_UNITS.length - 1) {
    size /= 1024
    unit++
  }
  // Round first, then promote: 1023.95 KB must read "1.0 MB", not "1024.0 KB".
  const places = unit === 0 ? 0 : size >= 100 ? 0 : 1
  let shown = Number(size.toFixed(places))
  if (shown >= 1024 && unit < BYTE_UNITS.length - 1) {
    shown = Number((shown / 1024).toFixed(1))
    unit++
    return `${sign}${shown.toFixed(1)}${NBSP}${BYTE_UNITS[unit]}`
  }
  return `${sign}${shown.toFixed(places)}${NBSP}${BYTE_UNITS[unit]}`
}

const pad = (n: number) => String(n).padStart(2, "0")

/**
 * Seconds → "2d 03h", "1h 07m", "4m 12s", "45s": two units at most, the
 * second one zero-padded so a column of durations lines up.
 */
export function dur(seconds: Maybe<number>): string {
  if (missing(seconds) || !Number.isFinite(seconds)) return DASH
  const total = Math.max(0, Math.round(seconds))
  const d = Math.floor(total / 86400)
  const h = Math.floor((total % 86400) / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (d) return `${d}d ${pad(h)}h`
  if (h) return `${h}h ${pad(m)}m`
  if (m) return `${m}m ${pad(s)}s`
  return `${s}s`
}

/** A lag in minutes → "+0m", "+12m", "+1h 05m", "−3m". */
export function lag(minutes: Maybe<number>): string {
  if (missing(minutes)) return DASH
  const sign = minutes < 0 ? "−" : "+"
  const abs = Math.round(Math.abs(minutes))
  const h = Math.floor(abs / 60)
  return `${sign}${h ? `${h}h ${pad(abs % 60)}m` : `${abs}m`}`
}

/** Seconds → a schedule's period: "15m", "2h", "1d". */
export function interval(seconds: Maybe<number>): string {
  if (missing(seconds) || !Number.isFinite(seconds) || seconds <= 0) return DASH
  if (seconds % 86400 === 0) return `${seconds / 86400}d`
  if (seconds % 3600 === 0) return `${seconds / 3600}h`
  if (seconds % 60 === 0) return `${seconds / 60}m`
  return `${Math.round(seconds)}s`
}

// ── Time (UTC) ─────────────────────────────────────────────────────────────

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]

const parse = (iso: Maybe<string>): Date | null => {
  if (!iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * `now` as epoch ms; NaN when missing or unparseable. Never Date.now(): a
 * render that read the clock would disagree with its hydration. Relative
 * helpers print "—" for a NaN `now`; `day` and `slot` then show the year.
 */
const nowMs = (now: Maybe<string | number>): number =>
  typeof now === "number" ? now : now ? Date.parse(now) : Number.NaN

/** "2026-11-03": the UTC day of a timestamp ("" when missing). */
export function utcDay(iso: Maybe<string | number>): string {
  if (iso === null || iso === undefined) return ""
  const date = typeof iso === "number" ? new Date(iso) : parse(iso)
  return date ? date.toISOString().slice(0, 10) : ""
}

/** "09:05" (UTC): a time of day on its own (slot labels, "at 03:00"). */
export function hhmm(iso: Maybe<string>): string {
  const date = parse(iso)
  return date ? date.toISOString().slice(11, 16) : DASH
}

/** "3 Nov" (UTC), with the year when it is not `now`'s (or `now` is unknown). */
export function day(iso: Maybe<string>, now?: Maybe<string | number>): string {
  const date = parse(iso)
  if (!date) return DASH
  const base = `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`
  const year = new Date(nowMs(now)).getUTCFullYear()
  return date.getUTCFullYear() === year
    ? base
    : `${base} ${date.getUTCFullYear()}`
}

/**
 * The table timestamp, always date and time: "3 Nov 09:05" (UTC; the year
 * only when it is not `now`'s). One shape per column, so a bare "23:00"
 * never reads as a duration. Pair it with `fullStamp` in a `title`.
 */
export function slot(iso: Maybe<string>, now: Maybe<string | number>): string {
  if (!parse(iso)) return DASH
  return `${day(iso, now)} ${hhmm(iso)}`
}

/**
 * "2026-11-03 09:05:00Z": the exact form an operator matches against logs,
 * for tooltips and copy. `"minute"` gives "2026-11-03 09:05Z" for a time
 * known only to the minute (printing ":00" would claim a precision nobody
 * measured).
 */
export function fullStamp(
  iso: Maybe<string>,
  precision: "second" | "minute" = "second"
): string {
  const date = parse(iso)
  if (!date) return DASH
  return (
    date
      .toISOString()
      .slice(0, precision === "minute" ? 16 : 19)
      .replace("T", " ") + "Z"
  )
}

/** "18 Oct–16 Nov" (UTC; one day: "3 Nov"). Missing ends → "—". */
export function dayRange(
  from: Maybe<string>,
  to: Maybe<string>,
  now?: Maybe<string | number>
): string {
  if (!parse(from) || !parse(to)) return DASH
  const a = day(from, now)
  const b = day(to, now)
  return a === b ? a : `${a}–${b}`
}

/**
 * "just now", "4m ago", "2h ago", "3d ago", "in 12m": the same unit letters
 * as `dur` ("4m 12s"), so a page has one way to write a span of time.
 * "never" when missing; "—" when `now` is missing or unparseable (useNow:
 * null until the page has a clock).
 */
export function ago(iso: Maybe<string>, now: Maybe<string | number>): string {
  const date = parse(iso)
  if (!date) return "never"
  const at = nowMs(now)
  if (!Number.isFinite(at)) return DASH
  const seconds = Math.round((at - date.getTime()) / 1000)
  const future = seconds < 0
  const s = Math.abs(seconds)
  if (s < 30) return "just now"
  const text =
    s < 3600
      ? `${Math.max(1, Math.round(s / 60))}m`
      : s < 86400
        ? `${Math.round(s / 3600)}h`
        : `${Math.round(s / 86400)}d`
  return future ? `in ${text}` : `${text} ago`
}

/** A due time: "in 4m", "in 2h"; "due" once it has passed. */
export function until(iso: Maybe<string>, now: Maybe<string | number>): string {
  const date = parse(iso)
  if (!date) return DASH
  const at = nowMs(now)
  if (!Number.isFinite(at)) return DASH
  const ahead = date.getTime() - at
  if (ahead <= 0) return "due"
  return ahead < 30_000 ? "in under a minute" : ago(iso, now)
}
