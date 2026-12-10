import React from "react";
import { useRouter } from "expo-router";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { useConversations } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { RefreshNote } from "../../src/components/RefreshNote";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { formatUtcToIst } from "../../src/lib/format";
import { colors, spacing } from "../../src/theme/tokens";
import { Badge, Card, EmptyState, ErrorState, LoadingState, Screen, Text } from "../../src/ui";
import { useT } from "../../src/i18n";

export default function ChatListScreen() {
  const router = useRouter();
  const { t } = useT();
  const chats = useConversations();

  if (chats.isPending) return <LoadingState label={t("chats.loading")} />;
  if (failedToLoad(chats)) {
    return <ErrorState message={friendlyMessage(chats.error)} onRetry={() => void chats.refetch()} retrying={chats.isFetching} />;
  }

  return (
    <Screen edges={[]}>
      <RefreshNote query={chats} />
      <FlatList
        data={chats.data}
        keyExtractor={(c) => c.conversation_id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={chats.isRefetching} onRefresh={() => void chats.refetch()} colors={[colors.teal]} />
        }
        ListEmptyComponent={
          <EmptyState
            title={t("chats.emptyTitle")}
            message={t("chats.emptyBody")}
          />
        }
        renderItem={({ item }) => (
          <Card onPress={() => router.push(`/chat/${item.conversation_id}`)}>
            <View style={styles.head}>
              <PosterAvatar userId={item.other_user_id} name={item.other_name ?? t("chats.someone")} size={40} />
              <View style={styles.flex}>
                <View style={styles.row}>
                  <Text variant="bodyStrong">{item.other_name ?? t("chats.someone")}</Text>
                  {item.unread > 0 ? <Badge label={t("chats.new", { count: item.unread })} tone="teal" /> : null}
                </View>
                <Text variant="caption" color="inkMuted">
                  {item.my_role === "client" ? t("chats.workerOnYourGig") : t("chats.client")}
                </Text>
                <Text variant={item.unread > 0 ? "bodyStrong" : "caption"} color={item.unread > 0 ? "ink" : "inkMuted"} numberOfLines={1}>
                  {item.last_body ?? t("chats.noMessages")}
                </Text>
                {item.last_message_at ? (
                  <Text variant="caption" color="inkMuted">
                    {formatUtcToIst(item.last_message_at)}
                  </Text>
                ) : null}
              </View>
            </View>
          </Card>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.md, paddingBottom: spacing.xl, flexGrow: 1 },
  head: { flexDirection: "row", gap: spacing.md, alignItems: "flex-start" },
  flex: { flex: 1 },
  row: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: spacing.xs },
});
