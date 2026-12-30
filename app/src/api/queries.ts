import type { City } from "../lib/cities";
import type { Coords } from "../lib/location";
import type { MapQuery } from "../lib/clusterMap";
import { filterQuery, type GigFilters, type StartsWhen } from "../lib/gigFilters";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useSession } from "../auth/SessionContext";
import { useChatSocket } from "../realtime/ChatSocketProvider";
import { api } from "./instance";
import { PHONE_WIDGET } from "../config/env";

/**
 * Every server read the app makes, in one place. Screens never call `api.get` for data they
 * display: they use these hooks, so caching, keys and "only when signed in" are the same
 * everywhere. Keys live here so a mutation can't invalidate a typo'd key.
 */
export const queryKeys = {
  me: ["me"] as const,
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
  workStats: ["me", "stats", "work"] as const,
  hiringStats: ["me", "stats", "hiring"] as const,
  availability: ["me", "availability"] as const,
  payments: ["me", "payments"] as const,
  inbox: ["inbox"] as const,
  notificationPrefs: ["me", "notification-prefs"] as const,
  conversations: ["conversations"] as const,
  blocks: ["blocks"] as const,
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

function useSignedIn(): boolean {
  return useSession().status === "signedIn";
}

export function useMe() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: ({ signal }) => api.get("/v1/me", { signal }),
    enabled,
  });
}

export interface Category {
  code: string;
  name: string;
}

/** Terms + Privacy the person accepts (Play user-content rule), and the public pages. */
export interface LegalInfo {
  version: string;
  terms_url: string;
  privacy_url: string;
  delete_account_url: string;
}

/** Where sign-up / sign-in / reset codes go (12 Dec 2026: "email" until SMS DLT is approved). */
export type CodeChannel = "email" | "sms";

/** The code channel from /v1/meta. Until meta has loaded this says "email", today's setting;
 * a server that still texts codes answers an email request with a clear error, not silence. */
export function useCodeChannel(): CodeChannel {
  return useMeta().data?.codeChannel ?? "email";
}

/** Sign-up sends a code to the phone (MSG91 widget) AND to the email; either one is enough. */
export function useSignUpCodesToBoth(): boolean {
  return useMeta().data?.phoneWidget ?? false;
}

/** The server accepts the MSG91 widget and this build has its ids. */
function usesPhoneWidget(meta: unknown): boolean {
  const serverOn = (meta as { auth?: { phone_widget?: boolean } }).auth?.phone_widget === true;
  if (serverOn && !PHONE_WIDGET && __DEV__) {
    console.warn(
      "MSG91 widget is on at the server, but this app has no EXPO_PUBLIC_MSG91_WIDGET_ID / _TOKEN (app/.env): codes go by email.",
    );
  }
  return serverOn && PHONE_WIDGET !== null;
}

/** How to reach Gigssy, from the server's settings. */
export interface SupportInfo {
  email: string | null;
  phone: string | null;
  reply_hours: number | null;
}

/** Cities and categories come from the server, so a new category needs no app release. */
export function useMeta() {
  return useQuery({
    queryKey: queryKeys.meta,
    queryFn: async ({ signal }) => {
      const raw = await api.get("/v1/meta", { signal, anonymous: true });
      return {
        categories: (raw.categories ?? []) as Category[],
        cities: (raw.cities ?? []) as City[],
        legal: (raw.legal ?? null) as LegalInfo | null,
        // Help page: null parts = the owner hasn't set them up, so nothing is shown.
        support: ((raw as { support?: unknown }).support ?? null) as SupportInfo | null,
        // M6a: set = ID-verified workers see a gig's address before an unlock (or soon will).
        addressVisibleFrom: ((raw as { address_visible_from?: string | null }).address_visible_from ?? null) as
          | string
          | null,
        // Where one-time codes go. Older servers send nothing: they only text codes.
        // With the MSG91 widget (server switch + ids in this build) sign-up and sign-in text them.
        codeChannel: (usesPhoneWidget(raw) ||
        ((raw as { auth?: { code_channel?: string } }).auth?.code_channel ?? "sms") !== "email"
          ? "sms"
          : "email") as CodeChannel,
        phoneWidget: usesPhoneWidget(raw),
      };
    },
    staleTime: 60 * 60 * 1000,
  });
}

/** Distances the feed filter offers. The API allows 1-50 km; 10 km is the product default. */
export const FEED_RADII_KM = [2, 5, 10, 25] as const;
export const DEFAULT_FEED_RADIUS_KM = 10;
export const FEED_PAGE_SIZE = 20;

/**
 * The nearby feed as cursor pages (`next_cursor` from `GET /v1/jobs`). "Load more" calls
 * `fetchNextPage`; pull to refresh calls `refetch`, which reloads the pages already shown.
 * Keyset cursors (not OFFSET) mean a gig posted meanwhile can't push a ticket onto two pages.
 */
export function useFeed(
  coords: { lat: number; lng: number } | null,
  only: GigFilters,
  /** Words to find in the title, description, area or category name; the server searches. */
  search: string | null = null
) {
  const enabled = useSignedIn() && coords != null;
  return useInfiniteQuery({
    queryKey: queryKeys.feed(coords?.lat ?? 0, coords?.lng ?? 0, only, search),
    queryFn: ({ signal, pageParam }) =>
      api.get("/v1/jobs", {
        signal,
        query: {
          lat: coords!.lat,
          lng: coords!.lng,
          radius_km: only.radiusKm,
          ...filterQuery(only),
          q: search,
          limit: FEED_PAGE_SIZE,
          cursor: pageParam,
        },
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled,
  });
}

/**
 * Someone's public card (name, badges, rating, photo). Job tickets use it for the poster's
 * photo: one request per poster, shared by all their tickets. `avatar_url` is a signed link
 * valid for an hour, so the cache is fresh for half of that.
 */
export function usePublicProfile(userId: string | null | undefined) {
  const enabled = useSignedIn() && !!userId;
  return useQuery({
    queryKey: queryKeys.publicProfile(userId ?? ""),
    queryFn: ({ signal }) => api.get("/v1/users/{user_id}/public", { signal, path: { user_id: userId! } }),
    enabled,
    staleTime: 30 * 60 * 1000,
  });
}

/** The most the API gives at once: the newest ratings first. */
export const REVIEWS_LIMIT = 50;

export interface Review {
  stars: number;
  comment: string | null;
  created_at: string;
  rater_name: string | null;
}

/** The ratings someone received. The contract says only "object" for this answer, so it is typed here. */
export function useUserRatings(userId: string | null | undefined) {
  const enabled = useSignedIn() && !!userId;
  return useQuery({
    queryKey: queryKeys.userRatings(userId ?? ""),
    queryFn: async ({ signal }) => {
      const raw = await api.get("/v1/users/{user_id}/ratings", {
        signal,
        path: { user_id: userId! },
        query: { limit: REVIEWS_LIMIT },
      });
      return { count: Number(raw.count ?? 0), items: (raw.items ?? []) as Review[] };
    },
    enabled,
  });
}

/** Workers per map square (M4). Kept 5 minutes, like on the server. */
export function useWorkerAreas(query: MapQuery | null, category: string | null) {
  const enabled = useSignedIn() && query !== null;
  return useQuery({
    queryKey: queryKeys.workerAreas(category, query?.zoom ?? 0, query?.bbox ?? ""),
    queryFn: async ({ signal }) => {
      const { cells } = await api.get("/v1/maps/clusters", {
        signal,
        query: { kind: "workers", ...query!, ...(category ? { category } : {}) },
      });
      return cells;
    },
    enabled,
    staleTime: 5 * 60_000,
    // While the map moves on, the last circles stay; for another kind of work they'd be wrong.
    placeholderData: (last, from) => (from?.queryKey[2] === (category ?? "all") ? last : undefined),
  });
}

/** The way by road from the worker to a gig whose address they may see (M6b). Costs money per call. */
export function useRoute(jobId: string, from: Coords | null) {
  // About 50 m: enough for a route, so walking across the room doesn't buy a new one.
  const at = from && { lat: Number(from.lat.toFixed(3)), lng: Number(from.lng.toFixed(3)) };
  return useQuery({
    queryKey: queryKeys.route(jobId, at ? `${at.lat},${at.lng}` : ""),
    // In the body, not the address: a position must not end up in server logs.
    queryFn: () => api.post("/v1/maps/routes", { body: { job_id: jobId, ...at! } }),
    enabled: useSignedIn() && at !== null,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Open gigs for the worker's map (M5): counts from afar, single gigs from zoom 14. */
export function useGigMap(
  query: MapQuery | null,
  only: { categories: string[] | null; starts: StartsWhen | null; minPay: number | null },
  search: string | null,
) {
  const enabled = useSignedIn() && query !== null;
  const wanted = filterQuery(only);
  const filter = JSON.stringify([wanted, search]);
  return useQuery({
    queryKey: queryKeys.gigMap(filter, query?.zoom ?? 0, query?.bbox ?? ""),
    queryFn: ({ signal }) =>
      api.get("/v1/maps/clusters", {
        signal,
        query: { kind: "jobs", ...query!, ...wanted, ...(search ? { q: search } : {}) },
      }),
    enabled,
    staleTime: 30_000,
    placeholderData: (last, from) => (from?.queryKey[2] === filter ? last : undefined),
  });
}

export function useJob(id: string | undefined) {
  const enabled = useSignedIn() && !!id;
  return useQuery({
    queryKey: queryKeys.job(id ?? ""),
    queryFn: ({ signal }) => api.get("/v1/jobs/{job_id}", { signal, path: { job_id: id! } }),
    enabled,
  });
}

/**
 * The 360° entrance photo's signed link (5 minutes). Refetched after 4 minutes so an open
 * viewer never holds an expired link. 403 PANO_LOCKED for anyone not allowed (BR-06).
 */
export function usePano(jobId: string | undefined, enabledFlag: boolean) {
  const enabled = useSignedIn() && !!jobId && enabledFlag;
  return useQuery({
    queryKey: queryKeys.pano(jobId ?? ""),
    queryFn: ({ signal }) => api.get("/v1/jobs/{job_id}/pano", { signal, path: { job_id: jobId! } }),
    enabled,
    staleTime: 4 * 60_000,
    refetchInterval: 4 * 60_000,
  });
}

/** Every consent record (DPDP), newest last: purpose, notice version, granted/withdrawn time. */
export function useConsents() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: queryKeys.consents,
    queryFn: ({ signal }) => api.get("/v1/me/consents", { signal }),
    enabled,
  });
}

/** People I blocked (F4.2), newest first: { user_id, display_name, created_at }. */
export function useBlocks() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: queryKeys.blocks,
    queryFn: ({ signal }) =>
      api.get("/v1/blocks", { signal }) as Promise<
        { user_id: string; display_name: string | null; created_at: string }[]
      >,
    enabled,
  });
}

/** Who I can still rate on this gig: empty before completion, after 72 h, or once all are rated. */
export function usePendingRatings(jobId: string | undefined, enabledFlag: boolean) {
  const enabled = useSignedIn() && !!jobId && enabledFlag;
  return useQuery({
    queryKey: queryKeys.pendingRatings(jobId ?? ""),
    queryFn: ({ signal }) =>
      api.get("/v1/jobs/{job_id}/ratings/pending", { signal, path: { job_id: jobId! } }) as Promise<{
        ratee_ids: string[];
      }>,
    enabled,
  });
}

export function useApplicants(jobId: string | undefined, enabledFlag: boolean) {
  const enabled = useSignedIn() && !!jobId && enabledFlag;
  return useQuery({
    queryKey: queryKeys.applicants(jobId ?? ""),
    queryFn: ({ signal }) =>
      api.get("/v1/jobs/{job_id}/applications", { signal, path: { job_id: jobId! } }),
    enabled,
  });
}

/** `wanted` false: don't ask the server (the bottom bar on the Need help side). */
export function useMyApplications(wanted = true) {
  const enabled = useSignedIn() && wanted;
  return useQuery({
    queryKey: queryKeys.myApplications,
    queryFn: ({ signal }) => api.get("/v1/me/applications", { signal }),
    enabled,
  });
}

export function useMyJobs() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: queryKeys.myJobs,
    queryFn: ({ signal }) => api.get("/v1/me/jobs", { signal }),
    enabled,
  });
}

/** My half-filled gig forms, newest first (6.4). */
export function useDrafts(wanted = true) {
  const enabled = useSignedIn() && wanted;
  return useQuery({
    queryKey: queryKeys.drafts,
    queryFn: ({ signal }) => api.get("/v1/me/job-drafts", { signal }),
    enabled,
  });
}

/** The gigs I keep for later (6.5): open ones first; a closed one leaves a day later. */
export function useSavedGigs() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: queryKeys.saved,
    queryFn: ({ signal }) => api.get("/v1/me/saved-jobs", { signal }),
    enabled,
  });
}

/** People I rated 5 stars after a gig, to invite again (6.8). Worked out by the server, so asked again each time. */
export function useFavourites() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: queryKeys.favourites,
    queryFn: ({ signal }) => api.get("/v1/me/favourite-workers", { signal }),
    enabled,
    refetchOnMount: "always",
  });
}

/** My own numbers as a worker (6.9). `wanted` = only while that side is on the screen. */
export function useWorkStats(wanted = true) {
  const enabled = useSignedIn() && wanted;
  return useQuery({
    queryKey: queryKeys.workStats,
    queryFn: ({ signal }) => api.get("/v1/me/stats/work", { signal }),
    enabled,
    refetchOnMount: "always",
  });
}

/** My own numbers as a client. */
export function useHiringStats(wanted = true) {
  const enabled = useSignedIn() && wanted;
  return useQuery({
    queryKey: queryKeys.hiringStats,
    queryFn: ({ signal }) => api.get("/v1/me/stats/hiring", { signal }),
    enabled,
    refetchOnMount: "always",
  });
}

export function useAvailability() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: queryKeys.availability,
    queryFn: ({ signal }) => api.get("/v1/me/availability", { signal }),
    enabled,
    refetchOnMount: "always",
  });
}

/** Gigs I finished in a month, "2026-12" (6.6). Always asked again: a gig may just have ended. */
export function useEarnings(month: string) {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: [...queryKeys.earnings, month],
    queryFn: ({ signal }) => api.get("/v1/me/earnings", { query: { month }, signal }),
    enabled,
    refetchOnMount: "always",
  });
}

/** What I paid Gigssy in a month, and what came back. */
export function useMyPayments(month: string) {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: [...queryKeys.payments, month],
    queryFn: ({ signal }) => api.get("/v1/me/payments", { query: { month }, signal }),
    enabled,
    refetchOnMount: "always",
  });
}

export function useMyPayment(paymentId: string) {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: [...queryKeys.payments, "one", paymentId],
    queryFn: ({ signal }) => api.get("/v1/me/payments/{payment_id}", { path: { payment_id: paymentId }, signal }),
    enabled,
    refetchOnMount: "always",
  });
}

/** My cases about gigs: running ones first. */
export function useDisputes() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: queryKeys.disputes,
    queryFn: ({ signal }) => api.get("/v1/disputes", { signal }),
    enabled,
  });
}

/** One case with its messages; asks again every 30 s while it runs. */
export function useDispute(id: string | undefined) {
  const enabled = useSignedIn() && !!id;
  return useQuery({
    queryKey: queryKeys.dispute(id ?? ""),
    queryFn: ({ signal }) => api.get("/v1/disputes/{dispute_id}", { signal, path: { dispute_id: id! } }),
    enabled,
    refetchInterval: (q) => (q.state.data?.status === "resolved" ? false : 30_000),
  });
}

export function useInbox() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: queryKeys.inbox,
    queryFn: ({ signal }) => api.get("/v1/inbox", { signal, query: { limit: 50 } }),
    enabled,
  });
}

export function useNotificationPrefs() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: queryKeys.notificationPrefs,
    queryFn: ({ signal }) => api.get("/v1/me/notification-prefs", { signal }),
    enabled,
  });
}

export interface ConversationRow {
  conversation_id: string;
  job_id: string;
  application_id: string | null;
  last_message_at: string | null;
  my_role: string;
  other_user_id: string;
  other_name: string | null;
  last_body: string | null;
  unread: number;
}

export function useConversations() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: queryKeys.conversations,
    queryFn: async ({ signal }) =>
      (await api.get("/v1/conversations", { signal, query: { limit: 50 } })) as unknown as ConversationRow[],
    enabled,
    refetchInterval: 15_000,
  });
}

/**
 * Newest first. While the chat socket is open, new messages arrive as pushes and polling
 * stops; when it is down (offline, connecting, background) the thread polls every 4 s.
 */
export function useMessages(conversationId: string | undefined) {
  const enabled = useSignedIn() && !!conversationId;
  const socketOpen = useChatSocket().state === "open";
  return useQuery({
    queryKey: queryKeys.messages(conversationId ?? ""),
    queryFn: ({ signal }) =>
      api.get("/v1/conversations/{conversation_id}/messages", {
        signal,
        path: { conversation_id: conversationId! },
        query: { limit: 50 },
      }),
    enabled,
    refetchInterval: socketOpen ? false : 4_000,
  });
}

export function useKycStatus() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: queryKeys.kyc,
    queryFn: ({ signal }) => api.get("/v1/kyc/status", { signal }),
    enabled,
  });
}

/** Worker plan: my free / paid days, price with GST, auto-pay. Opens the welcome days on first call. */
export function usePlan(enabled = true) {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: queryKeys.plan,
    queryFn: ({ signal }) => api.get("/v1/me/plan", { signal }),
    enabled: signedIn && enabled,
  });
}

/** F5.5: my invite code, the people it brought, and the plan days it earned. */
export function useReferral(enabled = true) {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: queryKeys.referral,
    queryFn: ({ signal }) => api.get("/v1/me/referral", { signal }),
    enabled: signedIn && enabled,
  });
}

/** F5.1: the job owner's boost choices (price, can buy now, running, pending). */
export function useBoostOptions(jobId: string | undefined, enabled = true) {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: queryKeys.boostOptions(jobId ?? ""),
    queryFn: ({ signal }) => api.get("/v1/jobs/{job_id}/boost-options", { path: { job_id: jobId! }, signal }),
    enabled: signedIn && enabled && !!jobId,
  });
}
