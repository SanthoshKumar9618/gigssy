import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert } from "react-native";
import { friendlyMessage } from "../api/client";
import { api } from "../api/instance";
import { queryKeys } from "../api/queries";
import { translate } from "../i18n";

/** Puts a gig in the saved list or takes it out (redesign 6.5): the gig page and the list. */
export function useSaveGig() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ jobId, save }: { jobId: string; save: boolean }) =>
      save
        ? api.put("/v1/me/saved-jobs/{job_id}", { path: { job_id: jobId } })
        : api.delete("/v1/me/saved-jobs/{job_id}", { path: { job_id: jobId } }),
    // Both waited for, so the heart doesn't flip back between the answer and the fresh page.
    onSettled: (_data, _err, { jobId }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.saved }),
        queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId), exact: true }),
      ]),
    onError: (err, { save }) => Alert.alert(translate(save ? "saved.saveFailed" : "saved.removeFailed"), friendlyMessage(err)),
  });
}
