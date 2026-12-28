import React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { useBlocks } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { PosterAvatar } from "../src/components/PosterAvatar";
import { formatUtcToIst } from "../src/lib/format";
import { refreshAfterBlock } from "../src/lib/safety";
import { colors, spacing } from "../src/theme/tokens";
import { Ban } from "../src/ui/icons";
import { Button, Card, EmptyState, ErrorState, LoadingState, Screen, Text } from "../src/ui";
import { useT } from "../src/i18n";

/** Profile → Blocked people (F4.2): who I blocked, and Unblock. */
export default function BlockedScreen() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const blocks = useBlocks();

  const unblock = useMutation({
    mutationFn: (userId: string) => api.delete("/v1/blocks/{blocked_user_id}", { path: { blocked_user_id: userId } }),
    onSuccess: () => refreshAfterBlock(queryClient),
    onError: (err) => Alert.alert(t("blocked.unblockFailed"), friendlyMessage(err)),
  });

  function confirmUnblock(userId: string, name: string) {
    Alert.alert(t("blocked.unblockTitle", { name }), t("blocked.unblockBody"), [
      { text: t("blocked.cancel"), style: "cancel" },
      { text: t("blocked.unblock"), onPress: () => unblock.mutate(userId) },
    ]);
  }

  if (blocks.isPending) return <LoadingState label={t("common.loading")} />;
  if (failedToLoad(blocks)) {
    return <ErrorState message={friendlyMessage(blocks.error)} onRetry={() => void blocks.refetch()} />;
  }
  if (blocks.data.length === 0) {
    return (
      <Screen>
        <EmptyState
          title={t("blocked.emptyTitle")}
          message={t("blocked.emptyBody")}
        />
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <View style={styles.note}>
        <Ban color={colors.neutralInk} size={18} />
        <Text variant="caption" color="neutralInk" style={styles.flex}>
          {`${t("blocked.bothWays")} ${t("report.private")}`}
        </Text>
      </View>
      {blocks.data.map((b) => {
        const name = b.display_name ?? t("chats.someone");
        return (
          <Card key={b.user_id}>
            <View style={styles.row}>
              <PosterAvatar userId={b.user_id} name={name} size={42} />
              <View style={styles.flex}>
                <Text variant="bodyStrong">{name}</Text>
                <Text variant="caption" color="inkMuted">
                  {t("blocked.at", { when: formatUtcToIst(b.created_at) })}
                </Text>
              </View>
              <Button
                title={t("blocked.unblock")}
                variant="secondary"
                loading={unblock.isPending && unblock.variables === b.user_id}
                onPress={() => confirmUnblock(b.user_id, name)}
              />
            </View>
          </Card>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  note: {
    flexDirection: "row",
    gap: spacing.sm + 2,
    padding: 14,
    borderRadius: 16,
    backgroundColor: colors.neutralSoft,
  },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  flex: { flex: 1 },
});
