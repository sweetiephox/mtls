/**
 * The panel's global keys, in one place so they can't fight:
 *
 * | key          | does                                       | owner                       |
 * | ------------ | ------------------------------------------ | --------------------------- |
 * | `/`          | focus the page's search box                | SearchInput                 |
 * | `/`          | open the palette (page has no search box)  | CommandPalette              |
 * | `d`          | flip light / dark                          | ThemeProvider (ThemeHotkey) |
 * | ⌘B / Ctrl+B  | fold the sidebar                           | ui/sidebar                  |
 * | ⌘K / Ctrl+K  | open / close the palette                   | CommandPalette              |
 * | ⌘S / Ctrl+S  | save the page's form                       | FormBar                     |
 *
 * Single keys (`/`, `d`) never fire while the reader is typing or inside a
 * widget that uses letters for typeahead (`isTypingTarget`). Chords with ⌘
 * or Ctrl work everywhere, inputs included, as they do in every editor.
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
