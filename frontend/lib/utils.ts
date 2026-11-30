import { kitConfig } from "@/kit.config"

export { cn } from "cn"

/** "Edge Board 2" → "edge-board-2"; "panel" when nothing is left. */
export function slugOf(name: string): string {
  return (
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "panel"
  )
}

/**
 * Browser-storage keys are per panel: several panels on one origin (one host,
 * different paths or ports behind one proxy name) would otherwise share and
 * overwrite each other's column choices, trail and scroll positions.
 * `panelStorageKey("trail")` → `"kit:<product-slug>:trail"`, the slug made
 * from `kitConfig.productName`.
 */
export const PANEL_STORAGE_PREFIX = `kit:${slugOf(kitConfig.productName)}:`
export const panelStorageKey = (name: string): string =>
  PANEL_STORAGE_PREFIX + name
