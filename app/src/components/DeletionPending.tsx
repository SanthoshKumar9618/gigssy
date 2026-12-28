import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { friendlyMessage } from "../api/client";
import { api } from "../api/instance";
import { queryKeys } from "../api/queries";
import { useT } from "../i18n";
import { formatUtcToIst } from "../lib/format";
import { deletionErrorMessage, UNDO_DAYS } from "../lib/privacy";
import { Badge, Button, Card, Text } from "../ui";

/** Asking for deletion and taking it back: the same two calls on Privacy and Delete account. */
export function useDeletion() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [eraseAfter, setEraseAfter] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const request = useMutation({
    mutationFn: () => api.post("/v1/me/deletion-request") as Promise<{ erase_after: string }>,
    onSuccess: (res) => {
      setEraseAfter(res.erase_after);
      setMessage(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
    onError: (err) => setMessage(friendlyMessage(err)),
  });
  const undo = useMutation({
    mutationFn: () => api.post("/v1/me/deletion-request/cancel"),
    onSuccess: () => {
      setEraseAfter(null);
      setMessage(t("privacy.cancelled"));
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
    onError: (err) => setMessage(deletionErrorMessage(err, friendlyMessage)),
  });
  return { eraseAfter, message, request, undo };
}

/** Shown while the account waits to be erased: until when, and the button that stops it. */
export function DeletionPending({ deletion }: { deletion: ReturnType<typeof useDeletion> }) {
  const { t } = useT();
  const { eraseAfter, message, undo } = deletion;
  return (
    <Card>
      <Badge label={t("privacy.requested")} tone="coral" />
      <Text variant="heading">{t("privacy.willDelete")}</Text>
      <Text variant="body" color="inkMuted">
        {eraseAfter
          ? t("privacy.erasedAfter", { when: formatUtcToIst(eraseAfter) })
          : t("privacy.erasedDays", { days: UNDO_DAYS })}
      </Text>
      {message ? (
        <Text variant="caption" color={undo.isSuccess ? "tealInk" : "coralInk"} role="alert">
          {message}
        </Text>
      ) : null}
      <Button title={t("privacy.undo")} variant="accent" block loading={undo.isPending} onPress={() => undo.mutate()} />
    </Card>
  );
}
