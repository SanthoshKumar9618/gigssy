import React from "react";
import { useRouter } from "expo-router";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { useConversations } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { RefreshNote } from "../../src/components/RefreshNote";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { shortWhen } from "../../src/lib/notifications";
import { colors, fonts, radii, spacing } from "../../src/theme/tokens";
import { Card, EmptyState, ErrorState, LoadingState, Screen, Text } from "../../src/ui";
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
        ListFooterComponent={
          chats.data.length > 0 ? (
            <Text variant="caption" color="inkMuted" style={styles.footer}>
              {t("chats.footer")}
            </Text>
          ) : undefined
        }
        ListEmptyComponent={
          <EmptyState
            title={t("chats.emptyTitle")}
            message={t("chats.emptyBody")}
          />
        }
        renderItem={({ item }) => {
          // U5: one tight row: who · when, their role, the last line; unread as an amber count.
          const name = item.other_name ?? t("chats.someone");
          const unread = item.unread > 0;
          return (
            <Card
              onPress={() => router.push(`/chat/${item.conversation_id}`)}
              accessibilityLabel={unread ? `${name}, ${t("chats.new", { count: item.unread })}` : name}
            >
              <View style={styles.head}>
                <PosterAvatar userId={item.other_user_id} name={name} size={48} />
                <View style={styles.flex}>
                  <View style={styles.row}>
                    <Text variant="bodyStrong" numberOfLines={1} style={styles.flex}>
                      {name}
                    </Text>
                    {item.last_message_at ? (
                      <Text variant="caption" color={unread ? "amberInk" : "inkMuted"}>
                        {shortWhen(item.last_message_at)}
                      </Text>
                    ) : null}
                  </View>
                  <Text variant="caption" color="inkMuted">
                    {item.my_role === "client" ? t("chats.workerOnYourGig") : t("chats.client")}
                  </Text>
                  <View style={styles.row}>
                    <Text
                      variant={unread ? "bodyStrong" : "caption"}
                      color={unread ? "ink" : "inkMuted"}
                      numberOfLines={1}
                      style={styles.flex}
                    >
                      {item.last_body ?? t("chats.noMessages")}
                    </Text>
                    {unread ? (
                      <View style={styles.count} importantForAccessibility="no-hide-descendants">
                        <Text variant="caption" color="navy" style={styles.countText}>
                          {item.unread > 99 ? "99+" : String(item.unread)}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>
            </Card>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.md, paddingBottom: spacing.xl, flexGrow: 1 },
  head: { flexDirection: "row", gap: spacing.md, alignItems: "center" },
  flex: { flex: 1 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  count: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.amber,
    alignItems: "center",
    justifyContent: "center",
  },
  countText: { fontFamily: fonts.sansBold },
  footer: { textAlign: "center", paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
});
