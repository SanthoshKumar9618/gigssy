import React from "react";
import { useRouter } from "expo-router";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { useConversations } from "../../src/api/queries";
import { formatUtcToIst } from "../../src/lib/format";
import { colors, spacing } from "../../src/theme/tokens";
import { Badge, Card, EmptyState, ErrorState, LoadingState, Screen, Text } from "../../src/ui";

export default function ChatListScreen() {
  const router = useRouter();
  const chats = useConversations();

  if (chats.isPending) return <LoadingState label="Loading chats…" />;
  if (chats.isError) {
    return <ErrorState message={friendlyMessage(chats.error)} onRetry={() => void chats.refetch()} retrying={chats.isFetching} />;
  }

  return (
    <Screen edges={[]}>
      <FlatList
        data={chats.data}
        keyExtractor={(c) => c.conversation_id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={chats.isRefetching} onRefresh={() => void chats.refetch()} colors={[colors.teal]} />
        }
        ListEmptyComponent={
          <EmptyState
            title="No chats yet"
            message="A chat opens when a client accepts an application. Phone numbers stay hidden until unlock."
          />
        }
        renderItem={({ item }) => (
          <Card onPress={() => router.push(`/chat/${item.conversation_id}`)}>
            <View style={styles.row}>
              <Text variant="bodyStrong">{item.other_name ?? "Gigssy user"}</Text>
              {item.unread > 0 ? <Badge label={`${item.unread} new`} tone="teal" /> : null}
            </View>
            <Text variant="caption" color="inkMuted" numberOfLines={1}>
              {item.last_body ?? "No messages yet"}
            </Text>
            {item.last_message_at ? (
              <Text variant="caption" color="inkFaint">
                {formatUtcToIst(item.last_message_at)}
              </Text>
            ) : null}
          </Card>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.md, paddingBottom: spacing.xl, flexGrow: 1 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
});
