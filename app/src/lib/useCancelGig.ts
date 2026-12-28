import { Alert } from "react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { friendlyMessage } from "../api/client";
import { api } from "../api/instance";
import { queryKeys } from "../api/queries";
import { translate } from "../i18n";
import type { CancelReason } from "./applicants";

/** Cancel my gig, from its page or from "Edit gig". */
export function useCancelGig(id: string | undefined, onDone?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reason: CancelReason) => api.post("/v1/jobs/{job_id}/cancel", { path: { job_id: id! }, body: { reason } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(id!) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.applicants(id!) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
      onDone?.();
    },
    onError: (err) => Alert.alert(translate("job.cancelFailed"), friendlyMessage(err)),
  });
}
