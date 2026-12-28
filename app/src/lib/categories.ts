import type { Category } from "../api/queries";

/**
 * Categories whose name has a word starting with each typed word, so "hel" finds "Home help"
 * but not "Wheel repair". Nothing typed = every category, in the server's order.
 */
export function searchCategories(categories: Category[], query: string): Category[] {
  const typed = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (typed.length === 0) return categories;
  return categories.filter((c) => {
    const words = c.name.toLowerCase().split(/[^\p{L}\p{N}]+/u);
    return typed.every((part) => words.some((w) => w.startsWith(part)));
  });
}

/**
 * The few categories shown as tiles over the feed: the person's own kinds of work first, then the
 * server's order. The picked ones are always among them, or nothing would show what is filtered.
 */
export function stripCategories(all: Category[], skills: string[], selected: string[], max = 10): Category[] {
  const mine = all.filter((c) => skills.includes(c.code));
  const shown = [...mine, ...all.filter((c) => !skills.includes(c.code))].slice(0, max);
  return [...all.filter((c) => selected.includes(c.code) && !shown.includes(c)), ...shown];
}
