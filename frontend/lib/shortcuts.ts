/**
 * The panel's global keys, in one place so they can't fight:
 *
 * | key          | does                                       | owner                       |
 * | ------------ | ------------------------------------------ | --------------------------- |
 * | `/`          | focus the page's search box                | SearchInput                 |
 * | `/`          | open the phone filter sheet at its search  | FilterBar                   |
 * | `/`          | open the palette (page has no search box)  | CommandPalette              |
 * | `d`          | flip light / dark                          | ThemeProvider (ThemeHotkey) |
 * | ⌘B / Ctrl+B  | fold the sidebar                           | ui/sidebar                  |
 * | ⌘K / Ctrl+K  | open / close the palette                   | CommandPalette              |
 * | ⌘S / Ctrl+S  | save the page's form                       | FormBar                     |
 *
 * Single keys (`/`, `d`) never fire while the reader is typing or inside a
 * widget that uses letters for typeahead (`isTypingTarget`). Chords with ⌘
 * or Ctrl work everywhere, inputs included, as they do in every editor.
 *
 * `/` goes to one place, `slashSearchTarget()`, whichever listener runs
 * first: the first search box on screen and enabled; else a closed phone
 * filter sheet that holds one (its Filters button, `data-filter-opener`);
 * else the palette. A search box in a hidden desktop row never takes it.
 */

/** Typing into a field, or in a widget whose letters are typeahead. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement))
    return false
  if (
    target.closest(
      "[role=menu],[role=listbox],[role=slider],[role=combobox],[role=dialog],[role=alertdialog]"
    )
  )
    return true
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  )
}

type KeyLike = Pick<
  KeyboardEvent,
  "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
>

/** ⌘K on a Mac, Ctrl+K elsewhere (either is accepted on both). */
export function isPaletteShortcut(event: KeyLike): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "k"
  )
}

/** A bare key with no modifiers (Shift allowed only where it makes the key). */
export function isBareKey(event: KeyLike, key: string): boolean {
  return (
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    event.key.toLowerCase() === key
  )
}

/**
 * Rendered: laid out, not `display: none` itself or under a hidden ancestor
 * (`max-md:hidden`), nor `visibility: hidden`.
 */
export function isRendered(element: HTMLElement): boolean {
  if (typeof element.checkVisibility === "function")
    return element.checkVisibility({ visibilityProperty: true })
  for (let at: HTMLElement | null = element; at; at = at.parentElement) {
    const style = getComputedStyle(at)
    if (style.display === "none") return false
    if (at === element && style.visibility === "hidden") return false
  }
  return true
}

/** A SearchInput that takes `/` (its `slashShortcut`, on by default). */
export const SLASH_INPUT =
  '[data-slot=search-input] input[aria-keyshortcuts="/"]'

/**
 * Where `/` goes (see the table above): the first enabled search box on
 * screen (`SLASH_INPUT`), else the Filters button of a
 * phone filter sheet whose (hidden) row holds a search box, else null (the
 * palette).
 */
export function slashSearchTarget(
  root: ParentNode = document
): HTMLElement | null {
  const inputs = root.querySelectorAll<HTMLInputElement>(SLASH_INPUT)
  for (const input of inputs)
    if (!input.disabled && isRendered(input)) return input
  const openers = root.querySelectorAll<HTMLElement>("[data-filter-opener]")
  for (const opener of openers) {
    const bar = opener.closest("[data-slot=filter-bar]")
    if (
      isRendered(opener) &&
      bar?.querySelector(`[data-slot=filter-row] ${SLASH_INPUT}`)
    )
      return opener
  }
  return null
}
