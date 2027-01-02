import { filterQuery, type GigFilters } from "../lib/gigFilters";

/**
 * The cache keys of every server read, in one place, so a mutation can't invalidate a typo'd key.
 * Apart from ./queries because the session needs a key too, and ./queries needs the session.
 */
export const queryKeys = {
  me: ["me"] as const,
  contact: ["me", "contact"] as const,
  meta: ["meta"] as const,
  // ~110 m of rounding: a GPS wobble while walking doesn't throw away the loaded pages.
  feed: (lat: number, lng: number, only: GigFilters, search: string | null) =>
    ["feed", lat.toFixed(3), lng.toFixed(3), only.radiusKm, filterQuery(only), search ?? ""] as const,
  feedAll: ["feed"] as const,
  publicProfile: (userId: string) => ["users", userId, "public"] as const,
  userRatings: (userId: string) => ["users", userId, "ratings"] as const,
  job: (id: string) => ["job", id] as const,
  pano: (jobId: string) => ["job", jobId, "pano"] as const,
  pendingRatings: (jobId: string) => ["job", jobId, "ratings", "pending"] as const,
  applicants: (jobId: string) => ["job", jobId, "applicants"] as const,
  myApplications: ["me", "applications"] as const,
  myJobs: ["me", "jobs"] as const,
  drafts: ["me", "job-drafts"] as const,
  saved: ["me", "saved-jobs"] as const,
  favourites: ["me", "favourite-workers"] as const,
  earnings: ["me", "earnings"] as const,
  calendar: ["me", "calendar"] as const,
  reminders: ["me", "reminders"] as const,
  workStats: ["me", "stats", "work"] as const,
  hiringStats: ["me", "stats", "hiring"] as const,
  availability: ["me", "availability"] as const,
  payments: ["me", "payments"] as const,
  inbox: ["inbox"] as const,
  notificationPrefs: ["me", "notification-prefs"] as const,
  conversations: ["conversations"] as const,
  blocks: ["blocks"] as const,
  presence: (userIds: string[]) => ["presence", ...userIds] as const,
  myPresence: ["me", "presence"] as const,
  consents: ["me", "consents"] as const,
  messages: (conversationId: string) => ["conversations", conversationId, "messages"] as const,
  kyc: ["kyc"] as const,
  unlock: (orderId: string) => ["unlock", orderId] as const,
  boostOptions: (jobId: string) => ["job", jobId, "boost-options"] as const,
  referral: ["me", "referral"] as const,
  plan: ["me", "plan"] as const,
  disputes: ["disputes"] as const,
  dispute: (id: string) => ["disputes", id] as const,
  workerAreas: (category: string | null, zoom: number, bbox: string) =>
    ["map", "workers", category ?? "all", zoom, bbox] as const,
  route: (jobId: string, from: string) => ["map", "route", jobId, from] as const,
  gigMap: (filter: string, zoom: number, bbox: string) => ["map", "gigs", filter, zoom, bbox] as const,
};
