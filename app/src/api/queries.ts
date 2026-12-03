import { useQuery } from "@tanstack/react-query";
import { useSession } from "../auth/SessionContext";
import { api } from "./instance";

/**
 * Every server read the app makes, in one place. Screens never call `api.get` for data they
 * display: they use these hooks, so caching, keys and "only when signed in" are the same
 * everywhere. Keys live here so a mutation can't invalidate a typo'd key.
 */
export const queryKeys = {
  me: ["me"] as const,
  meta: ["meta"] as const,
  feed: (lat: number, lng: number, category: string | null) =>
    ["feed", lat.toFixed(3), lng.toFixed(3), category ?? "all"] as const,
  feedAll: ["feed"] as const,
  job: (id: string) => ["job", id] as const,
  applicants: (jobId: string) => ["job", jobId, "applicants"] as const,
  myApplications: ["me", "applications"] as const,
  myJobs: ["me", "jobs"] as const,
  inbox: ["inbox"] as const,
  conversations: ["conversations"] as const,
  messages: (conversationId: string) => ["conversations", conversationId, "messages"] as const,
  kyc: ["kyc"] as const,
  unlock: (orderId: string) => ["unlock", orderId] as const,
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

/** Cities and categories come from the server, so a new category needs no app release. */
export function useMeta() {
  return useQuery({
    queryKey: queryKeys.meta,
    queryFn: async ({ signal }) => {
      const raw = await api.get("/v1/meta", { signal, anonymous: true });
      return {
        categories: (raw.categories ?? []) as Category[],
        cities: (raw.cities ?? []) as { code: string; name: string; is_live: boolean }[],
      };
    },
    staleTime: 60 * 60 * 1000,
  });
}

export function useFeed(coords: { lat: number; lng: number } | null, category: string | null) {
  const enabled = useSignedIn() && coords != null;
  return useQuery({
    queryKey: queryKeys.feed(coords?.lat ?? 0, coords?.lng ?? 0, category),
    queryFn: ({ signal }) =>
      api.get("/v1/jobs", {
        signal,
        query: { lat: coords!.lat, lng: coords!.lng, radius_km: 10, category, limit: 50 },
      }),
    enabled,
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

/** Newest first. Polls while the thread is open; the WebSocket replaces polling later. */
export function useMessages(conversationId: string | undefined) {
  const enabled = useSignedIn() && !!conversationId;
  return useQuery({
    queryKey: queryKeys.messages(conversationId ?? ""),
    queryFn: ({ signal }) =>
      api.get("/v1/conversations/{conversation_id}/messages", {
        signal,
        path: { conversation_id: conversationId! },
        query: { limit: 50 },
      }),
    enabled,
    refetchInterval: 4_000,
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
