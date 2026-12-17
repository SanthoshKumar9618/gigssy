/**
 * The letter of a one-key shortcut, or null when the key belongs to something else: typing in a
 * field, a browser shortcut (Ctrl+R), or a key held down (one press = one action).
 */
export function shortcutKey(e: KeyboardEvent): string | null {
  if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return null;
  const t = e.target;
  if (t instanceof HTMLElement) {
    if (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return null;
    if (t instanceof HTMLInputElement && t.type !== "radio" && t.type !== "checkbox") return null;
  }
  return e.key.length === 1 ? e.key.toLowerCase() : null;
}

/** The row to show after `id` leaves the list: the next one, else the one before it. */
export function neighbour<T>(rows: T[], id: string, idOf: (row: T) => string): T | null {
  const i = rows.findIndex((r) => idOf(r) === id);
  if (i === -1) return null;
  return rows[i + 1] ?? rows[i - 1] ?? null;
}
