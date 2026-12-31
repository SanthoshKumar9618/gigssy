import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { gigssyWebApi } from "../../api/client";
import type { StaffPresence } from "../../api/types";

const ASK_EVERY_MS = 30_000;
const MOST_AT_ONCE = 100; // the server's limit for one question

export interface PresenceAnswer {
  /** Everybody with the app open; undefined while unknown. */
  onlineNow: number | undefined;
  /** Undefined while unknown; then somebody who is missing never opened the app. */
  people: Map<string, StaffPresence> | undefined;
  failed: boolean;
}

/** Who has the app open, asked again every half minute. Apart from the user list, because every look
 * at that one is written to the audit log. */
export function usePresence(userIds: string[] | undefined): PresenceAnswer {
  const ids = [...new Set(userIds ?? [])].sort();
  const { data, isError } = useQuery({
    queryKey: ["admin", "presence", ids],
    queryFn: async () => {
      const parts = [];
      for (let i = 0; i < Math.max(ids.length, 1); i += MOST_AT_ONCE) parts.push(ids.slice(i, i + MOST_AT_ONCE));
      const pages = await Promise.all(parts.map((part) => gigssyWebApi.getPresence(part)));
      return { onlineNow: pages[0].online_now, people: new Map(pages.flatMap((p) => p.people).map((p) => [p.user_id, p])) };
    },
    enabled: userIds !== undefined,
    refetchInterval: ASK_EVERY_MS,
    placeholderData: keepPreviousData,
  });
  // A failed refresh must not leave "Online" standing for somebody who has gone.
  return isError || !data ? { onlineNow: undefined, people: undefined, failed: isError } : { ...data, failed: false };
}
