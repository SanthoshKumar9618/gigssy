import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { isApiError } from "../../src/api/errors";
import { api } from "../../src/api/instance";
import { queryKeys, useDisputes } from "../../src/api/queries";
import { CaseCard } from "../../src/components/CaseCard";
import { KindChoice } from "../../src/components/KindChoice";
import { useT } from "../../src/i18n";
import { ACCOUNT_KINDS, type DisputeKind, MESSAGE_MAX, newCaseProblem } from "../../src/lib/disputes";
import { colors } from "../../src/theme/tokens";
import { BottomBar, Button, LoadingState, Screen, Text, TextField } from "../../src/ui";
import { SendHorizontal } from "../../src/ui/icons";

/**
 * "Ask Gigssy" (A2): a case that isn't about a gig. Opened from Help, and with the kind already
 * chosen from the suspended page, a refused ID check and a payment. It works while suspended.
 */
export default function AskGigssyScreen() {
  const params = useLocalSearchParams<{ kind?: string }>();
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  const cases = useDisputes();
  const [kind, setKind] = useState<DisputeKind | null>(ACCOUNT_KINDS.find((k) => k === params.kind) ?? null);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: () => api.post("/v1/disputes", { body: { kind: kind!, message: message.trim() } }),
    onSuccess: (made) => {
      queryClient.setQueryData(queryKeys.dispute(made.dispute_id), made);
      void queryClient.invalidateQueries({ queryKey: queryKeys.disputes });
      router.replace(`/help/${made.dispute_id}` as Href);
    },
    onError: (err) => {
      // The list was stale: another phone opened the case. The refreshed list then offers it.
      if (isApiError(err, "DISPUTE_OPEN")) void queryClient.invalidateQueries({ queryKey: queryKeys.disputes });
      setProblem(friendlyMessage(err));
    },
  });

  if (cases.isPending) return <LoadingState label={t("common.loading")} />;
  const running = cases.data?.find((d) => d.job_id === null && d.kind === kind && d.status !== "resolved");

  function submit() {
    const p = newCaseProblem(kind, message);
    setProblem(p);
    if (!p) send.mutate();
  }

  return (
    <View style={styles.page}>
      <Screen scroll edges={[]}>
        <Text variant="heading">{t("ask.what")}</Text>
        <KindChoice
          label={t("ask.what")}
          kinds={ACCOUNT_KINDS}
          value={kind}
          onChange={(k) => {
            setKind(k);
            setProblem(null);
          }}
        />
        {running ? (
          <>
            <Text variant="bodyStrong">{t("ask.already")}</Text>
            <Text variant="body" color="inkMuted">
              {t("newcase.alreadyBody")}
            </Text>
            <CaseCard dispute={running} onPress={() => router.replace(`/help/${running.dispute_id}` as Href)} />
          </>
        ) : (
          <>
            <TextField
              label={t("newcase.message")}
              value={message}
              onChangeText={setMessage}
              maxLength={MESSAGE_MAX}
              multiline
              placeholder={t("report.detailsPlaceholder")}
            />
            <Text variant="caption" color="inkMuted">
              {t("ask.private")}
            </Text>
          </>
        )}
      </Screen>
      {running ? null : (
        <BottomBar>
          {problem ? (
            <Text variant="caption" color="coralInk" role="alert">
              {problem}
            </Text>
          ) : null}
          <Button
            title={t("newcase.send")}
            variant="accent"
            block
            loading={send.isPending}
            iconAfter={<SendHorizontal color={colors.onPrimary} size={18} />}
            onPress={submit}
          />
        </BottomBar>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: colors.paper } });
