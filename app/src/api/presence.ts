import { Alert } from "react-native";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../auth/SessionContext";
import { useT } from "../i18n";
import { friendlyMessage } from "./client";
import { api } from "./instance";
import { queryKeys } from "./queryKeys";
import type { Schemas } from "./types";

export type Presence = Schemas["PresenceOut"];

/** The server calls somebody online for a minute after their last sign of life. */
const ASK_EVERY_MS = 30_000;
const MOST_AT_ONCE = 100; // the server's limit; the first ones on the page count

/**
 * Who of these people is online, or when they were last seen. A person who is missing hides it
 * (or never opened the app). Extra information: while it loads or fails, the page shows nothing.
 */
export function usePresence(userIds: string[] | undefined): Map<string, Presence> {
  const signedIn = useSession().status === "signedIn";
  const ids = [...new Set((userIds ?? []).slice(0, MOST_AT_ONCE))].sort();
  const { data, isError } = useQuery({
    queryKey: queryKeys.presence(ids),
    queryFn: ({ signal }) => api.get("/v1/presence", { signal, query: { user_ids: ids } }),
    enabled: signedIn && ids.length > 0,
    refetchInterval: ASK_EVERY_MS,
    placeholderData: keepPreviousData,
  });
  // A failed refresh must not leave "Online" standing for somebody who has gone.
  return new Map(isError ? [] : data?.map((p) => [p.user_id, p]));
}

/** My switch "Show when I'm online"; `visible` is undefined until the server has answered. */
export function useMyPresence(): { visible: boolean | undefined; save: (visible: boolean) => void } {
  const signedIn = useSession().status === "signedIn";
  const { t } = useT();
  const queryClient = useQueryClient();
  const mine = useQuery({
    queryKey: queryKeys.myPresence,
    queryFn: ({ signal }) => api.get("/v1/me/presence", { signal }),
    enabled: signedIn,
  });
  const change = useMutation({
    mutationFn: (visible: boolean) => api.put("/v1/me/presence", { body: { visible } }),
    onSuccess: (saved) => queryClient.setQueryData(queryKeys.myPresence, saved),
    onError: (err) => Alert.alert(t("presence.failed"), friendlyMessage(err)),
  });
  // Moves at once; falls back to the saved answer if saving fails.
  return {
    visible: change.isPending ? change.variables : mine.data?.visible,
    save: (visible) => {
      if (!change.isPending) change.mutate(visible);
    },
  };
}
