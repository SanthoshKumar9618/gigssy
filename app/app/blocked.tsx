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
import { spacing } from "../src/theme/tokens";
import { Button, Card, EmptyState, ErrorState, LoadingState, Screen, Text } from "../src/ui";

/** Profile → Blocked people (F4.2): who I blocked, and Unblock. */
export default function BlockedScreen() {
  const queryClient = useQueryClient();
  const blocks = useBlocks();

  const unblock = useMutation({
    mutationFn: (userId: string) => api.delete("/v1/blocks/{blocked_user_id}", { path: { blocked_user_id: userId } }),
    onSuccess: () => refreshAfterBlock(queryClient),
    onError: (err) => Alert.alert("Couldn't unblock", friendlyMessage(err)),
  });

  function confirmUnblock(userId: string, name: string) {
    Alert.alert(`Unblock ${name}?`, "You'll see each other's gigs and chats again. They aren't told.", [
      { text: "Cancel", style: "cancel" },
      { text: "Unblock", onPress: () => unblock.mutate(userId) },
    ]);
  }

  if (blocks.isPending) return <LoadingState label="Loading…" />;
  if (failedToLoad(blocks)) {
    return <ErrorState message={friendlyMessage(blocks.error)} onRetry={() => void blocks.refetch()} />;
  }
  if (blocks.data.length === 0) {
    return (
      <Screen>
        <EmptyState
          title="Nobody blocked"
          message="Block someone from a gig, an applicant or a chat with “Report or block”."
        />
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <Text variant="caption" color="inkMuted">
        Blocking works both ways: neither of you sees the other's gigs, applications or chats.
      </Text>
      {blocks.data.map((b) => {
        const name = b.display_name ?? "Gigssy user";
        return (
          <Card key={b.user_id}>
            <View style={styles.row}>
              <PosterAvatar userId={b.user_id} name={name} size={40} />
              <View style={styles.flex}>
                <Text variant="bodyStrong">{name}</Text>
                <Text variant="caption" color="inkMuted">
                  Blocked {formatUtcToIst(b.created_at)}
                </Text>
              </View>
              <Button
                title="Unblock"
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
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  flex: { flex: 1 },
});
