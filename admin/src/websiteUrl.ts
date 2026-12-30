/** The public website is a project of its own (`website/`), so a link to it needs a full address. */
export function websiteUrl(): string {
  return import.meta.env.VITE_WEBSITE_URL || "https://gigssy.com";
}
