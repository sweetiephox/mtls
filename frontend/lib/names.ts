/**
 * Names of users, groups and certificate labels: 1–64 characters of
 * A–Z a–z 0–9 and "-", starting with a letter or digit (internal/names).
 */
export const NAME_RULE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/

export const NAME_HINT =
  "Letters, digits and -, starting with a letter or digit. Up to 64."

/** Why `value` isn't a valid name, or null when it is. */
export function nameProblem(value: string): string | null {
  if (!value) return "Required."
  if (value.length > 64) return "At most 64 characters."
  if (!/^[A-Za-z0-9]/.test(value)) return "Start with a letter or a digit."
  if (!NAME_RULE.test(value)) return "Only letters, digits and -."
  return null
}

/** The group every administrator is in; root can never leave it. */
export const SUDO = "sudo"
export const ROOT = "root"

/** Case-insensitive membership, as the backend compares names. */
export const hasName = (list: readonly string[], name: string) =>
  list.some((item) => item.toLowerCase() === name.toLowerCase())
