import type { City } from "../lib/cities";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useSession } from "../auth/SessionContext";
import { useChatSocket } from "../realtime/ChatSocketProvider";
import { api } from "./instance";

/**
 * Every server read the app makes, in one place. Screens never call `api.get` for data they
 * display: they use these hooks, so caching, keys and "only when signed in" are the same
 * everywhere. Keys live here so a mutation can't invalidate a typo'd key.
 */
export const queryKeys = {
  me: ["me"] as const,
  meta: ["meta"] as const,
  // ~110 m of rounding: a GPS wobble while walking doesn't throw away the loaded pages.
  feed: (lat: number, lng: number, category: string | null, radiusKm: number, search: string | null) =>
    ["feed", lat.toFixed(3), lng.toFixed(3), category ?? "all", radiusKm, search ?? ""] as const,
  feedAll: ["feed"] as const,
  publicProfile: (userId: string) => ["users", userId, "public"] as const,
  job: (id: string) => ["job", id] as const,
  pano: (jobId: string) => ["job", jobId, "pano"] as const,
  pendingRatings: (jobId: string) => ["job", jobId, "ratings", "pending"] as const,
  applicants: (jobId: string) => ["job", jobId, "applicants"] as const,
  myApplications: ["me", "applications"] as const,
  myJobs: ["me", "jobs"] as const,
  inbox: ["inbox"] as const,
  notificationPrefs: ["me", "notification-prefs"] as const,
  conversations: ["conversations"] as const,
  blocks: ["blocks"] as const,
  policeCheck: ["me", "police-check"] as const,
  consents: ["me", "consents"] as const,
  messages: (conversationId: string) => ["conversations", conversationId, "messages"] as const,
  kyc: ["kyc"] as const,
  unlock: (orderId: string) => ["unlock", orderId] as const,
  boostOptions: (jobId: string) => ["job", jobId, "boost-options"] as const,
  referral: ["me", "referral"] as const,
  plan: ["me", "plan"] as const,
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
  requires_police_check: boolean;
  unlock_paise: number;
}

/** Terms + Privacy the person accepts (Play user-content rule), and the public pages. */
export interface LegalInfo {
  version: string;
  terms_url: string;
  privacy_url: string;
  delete_account_url: string;
}

/** Worker plan (12 Dec 2026): which unlock model the admin has on, and what the plan costs. */
export interface PlanMeta {
  unlock_model: "plan" | "per_unlock";
  base_paise: number;
  gst_paise: number;
  total_paise: number;
  gst_bps: number;
  period_days: number;
  welcome_days: number;
  referral_days: number;
}

/** Where sign-up / sign-in / reset codes go (12 Dec 2026: "email" until SMS DLT is approved). */
export type CodeChannel = "email" | "sms";

/** The code channel from /v1/meta. Until meta has loaded this says "email", today's setting;
 * a server that still texts codes answers an email request with a clear error, not silence. */
export function useCodeChannel(): CodeChannel {
  return useMeta().data?.codeChannel ?? "email";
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
        // Older servers send no plan: they only know the fee per unlock.
        plan: ((raw as { plan?: unknown }).plan ?? null) as PlanMeta | null,
        // Where one-time codes go. Older servers send nothing: they only text codes.
        codeChannel: (((raw as { auth?: { code_channel?: string } }).auth?.code_channel ??
          "sms") === "email"
          ? "email"
          : "sms") as CodeChannel,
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
  category: string | null,
  radiusKm: number = DEFAULT_FEED_RADIUS_KM,
  /** Words to find in the title, description, area or category name; the server searches. */
  search: string | null = null
) {
  const enabled = useSignedIn() && coords != null;
  return useInfiniteQuery({
    queryKey: queryKeys.feed(coords?.lat ?? 0, coords?.lng ?? 0, category, radiusKm, search),
    queryFn: ({ signal, pageParam }) =>
      api.get("/v1/jobs", {
        signal,
        query: {
          lat: coords!.lat,
          lng: coords!.lng,
          radius_km: radiusKm,
          category,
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

/** My latest police verification (F4.3): status none | requested | in_review | cleared | rejected | expired. */
export function usePoliceCheck(enabledFlag = true) {
  const enabled = useSignedIn() && enabledFlag;
  return useQuery({
    queryKey: queryKeys.policeCheck,
    queryFn: ({ signal }) => api.get("/v1/police-checks/me", { signal }),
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

export function useMyApplications() {
  const enabled = useSignedIn();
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

/** F5.5: my invite code, people it brought, and my free unlocks. */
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
