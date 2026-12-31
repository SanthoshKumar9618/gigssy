import { useEffect } from "react";

export const SITE_URL = "https://gigssy.com";

interface PageInfo {
  title: string;
  description: string;
}

/** Every public page. public/sitemap.xml lists the same paths (a test compares them). */
export const PAGES: Record<string, PageInfo> = {
  "/": {
    title: "Gigssy: the app for small jobs near you",
    description:
      "What is Gigssy? An app for small jobs near you. Post a job and choose an ID-checked worker, or take a job and earn. Across India.",
  },
  "/for-clients": {
    title: "Find a worker near you today | Gigssy",
    description:
      "Post a small job, see who applies, and choose one ID-checked worker. Cleaning, moving, cooking, events and more. Posting is free.",
  },
  "/for-workers": {
    title: "Find same-day gigs near you | Gigssy",
    description: "See gigs near you with the pay and the time. Choose the work and hours you want. The client pays you directly.",
  },
  "/cities": {
    title: "Cities where Gigssy is open | Gigssy",
    description: "Search your city and see everywhere in India where you can post a gig or find work with Gigssy.",
  },
  "/pricing": {
    title: "Plans and prices | Gigssy",
    description: "Looking at gigs is free. See the plans workers need to apply, and what clients can pay for.",
  },
  "/safety": {
    title: "Safety | Gigssy",
    description: "How Gigssy checks IDs, keeps phone numbers private, and handles reports and blocks.",
  },
  "/help": {
    title: "Help | Gigssy",
    description: "Answers for clients and workers about gigs, plans, payments and your account.",
  },
  "/refunds": {
    title: "Refunds | Gigssy",
    description: "When Gigssy sends money back, and what happens to your plan.",
  },
  "/terms": { title: "Terms of use | Gigssy", description: "The rules for using Gigssy." },
  "/privacy": { title: "Privacy policy | Gigssy", description: "What Gigssy collects, why, and your choices." },
  "/delete-account": {
    title: "Delete your account | Gigssy",
    description: "Ask us to delete your Gigssy account, with or without the app.",
  },
};

/** Sets the tab title, description and canonical link, and puts them back when leaving the
 * public site, so the staff console keeps its own title. */
export function usePageInfo(pathname: string): void {
  useEffect(() => {
    const path = pathname.replace(/\/+$/, "") || "/";
    const page = PAGES[path];
    if (!page) return;
    const description = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const before = { title: document.title, description: description?.content };
    const canonical = document.createElement("link");
    canonical.rel = "canonical";
    canonical.href = `${SITE_URL}${path}`;
    document.head.append(canonical);
    document.title = page.title;
    if (description) description.content = page.description;
    return () => {
      document.title = before.title;
      if (description) description.content = before.description ?? "";
      canonical.remove();
    };
  }, [pathname]);
}
