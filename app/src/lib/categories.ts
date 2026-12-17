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
