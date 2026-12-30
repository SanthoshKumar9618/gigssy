/** Is this person's ID verified? The server decides (`/v1/me`); the app only explains it early. */
import { useCallback, useRef } from "react";
import { useFocusEffect } from "expo-router";
import { useMe } from "../api/queries";

/** What to tell somebody who can't post or apply yet; null once verified, or while unknown. */
export type IdCheckState = "none" | "in_review" | "rejected" | null;

export function idCheckState(kycStatus: string | undefined): IdCheckState {
  if (kycStatus === undefined || kycStatus === "verified") return null; // unknown: never nag or block
  return kycStatus === "in_review" || kycStatus === "rejected" ? kycStatus : "none";
}

/**
 * The state for a page that explains it. The tabs stay open behind the ID check, so each time
 * the page is shown again the answer is asked anew, until the person is verified.
 */
export function useIdCheck(): { state: IdCheckState; loading: boolean } {
  const me = useMe();
  const state = idCheckState(me.data?.kyc_status);
  const latest = useRef({ state, refetch: me.refetch });
  latest.current = { state, refetch: me.refetch };
  useFocusEffect(
    useCallback(() => {
      if (latest.current.state !== null) void latest.current.refetch();
    }, []),
  );
  return { state, loading: me.isLoading };
}
