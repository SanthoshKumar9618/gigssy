import { NAV_GROUPS } from "./navigation";

/** The address of the page. What somebody typed into a search box (a phone number?) stays out. */
export function shareLink(origin: string, pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete("q");
  const rest = params.toString();
  return `${origin}${pathname}${rest ? `?${rest}` : ""}`;
}

/** The menu's name for a page; a user's or a job's own page gets the name of its list. */
export function pageName(pathname: string): string {
  const items = NAV_GROUPS.flatMap((g) => g.items);
  const best = items
    .filter((i) => pathname === i.to || pathname.startsWith(`${i.to}/`))
    .sort((a, b) => b.to.length - a.to.length)[0];
  return best?.label ?? "Overview";
}
