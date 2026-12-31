import React, { useEffect, useState } from "react";
import { useNavigation, useRouter } from "expo-router";
import { FlatList, RefreshControl, StyleSheet, TextInput, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { usePresence } from "../../src/api/presence";
import { useConversations } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { RefreshNote } from "../../src/components/RefreshNote";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { PresenceLine } from "../../src/components/PresenceLine";
import { RoundButton } from "../../src/components/RoundButton";
import { searchChats } from "../../src/lib/chatOutbox";
import { shortWhen } from "../../src/lib/notifications";
import { presenceText } from "../../src/lib/presence";
import { usePullRefresh } from "../../src/lib/usePullRefresh";
import { colors, fonts, radii, shadows, spacing, touch, type } from "../../src/theme/tokens";
import { Card, EmptyState, ErrorState, LoadingState, Screen, Text } from "../../src/ui";
import { Lock, Search } from "../../src/ui/icons";
import { useT } from "../../src/i18n";

export default function ChatListScreen() {
  const router = useRouter();
  const { t } = useT();
  const chats = useConversations();
  const presence = usePresence(chats.data?.map((c) => c.other_user_id));
  const pull = usePullRefresh(chats.refetch, chats.isRefetching);
  const navigation = useNavigation();
  const [search, setSearch] = useState<string | null>(null); // null = the box is closed

  // The search button sits in the tab's header, once there is something to search.
  const any = !!chats.data?.length;
  const searching = search !== null;
  useEffect(() => {
    navigation.setOptions({
      headerRight: any
        ? () => <RoundButton kind={searching ? "close" : "search"} onPress={() => setSearch(searching ? null : "")} />
        : undefined,
    });
  }, [navigation, any, searching]);

  if (chats.isPending) return <LoadingState label={t("chats.loading")} />;
  if (failedToLoad(chats)) {
    return <ErrorState message={friendlyMessage(chats.error)} onRetry={() => void chats.refetch()} retrying={chats.isFetching} />;
  }

  return (
    <Screen edges={[]}>
      <RefreshNote query={chats} />
      {any && search !== null ? (
        <View style={styles.search}>
          <Search color={colors.inkMuted} size={20} />
          <TextInput
            autoFocus
            accessibilityLabel={t("chats.search")}
            placeholder={t("chats.search")}
            placeholderTextColor={colors.inkMuted}
            maxFontSizeMultiplier={2}
            autoCorrect={false}
            returnKeyType="search"
            value={search}
            onChangeText={setSearch}
            style={styles.searchInput}
          />
        </View>
      ) : null}
      <FlatList
        data={searchChats(chats.data, search ?? "")}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(c) => c.conversation_id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl {...pull} colors={[colors.teal]} />
        }
        ListFooterComponent={
          chats.data.length > 0 ? (
            <View style={styles.footer}>
              <Lock color={colors.tealInk} size={18} />
              <Text variant="caption" color="tealInk" style={styles.flex}>
                {t("chats.footer")}
              </Text>
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          any ? (
            <EmptyState title={t("chats.noMatch")} message={t("chats.noMatchBody")} />
          ) : (
            <EmptyState title={t("chats.emptyTitle")} message={t("chats.emptyBody")} />
          )
        }
        renderItem={({ item }) => {
          // U5: one tight row: who · when, their role, the last line; unread as an amber count.
          const name = item.other_name ?? t("chats.someone");
          const unread = item.unread > 0;
          const seen = presence.get(item.other_user_id);
          return (
            <Card
              style={styles.card}
              onPress={() => router.push(`/chat/${item.conversation_id}`)}
              accessibilityLabel={[name, seen && presenceText(seen), unread && t("chats.new", { count: item.unread })].filter(Boolean).join(", ")}
            >
              <View style={styles.head}>
                <PosterAvatar userId={item.other_user_id} name={name} size={50} />
                <View style={styles.flex}>
                  <View style={styles.row}>
                    <Text variant="bodyStrong" numberOfLines={1} style={[styles.flex, styles.name]}>
                      {name}
                    </Text>
                    {item.last_message_at ? (
                      <Text variant="caption" color={unread ? "amberInk" : "inkMuted"}>
                        {shortWhen(item.last_message_at)}
                      </Text>
                    ) : null}
                  </View>
                  <PresenceLine presence={seen} />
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
                        <Text variant="caption" color="onPrimary" style={styles.countText}>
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
  list: { gap: spacing.sm + 2, paddingBottom: spacing.xl, flexGrow: 1 },
  card: { paddingVertical: spacing.sm + 4, paddingHorizontal: 14, borderRadius: 20 },
  name: { fontFamily: fonts.sansBold },
  head: { flexDirection: "row", gap: spacing.sm + 4, alignItems: "center" },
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
  footer: { flexDirection: "row", gap: spacing.sm + 2, padding: 14, borderRadius: 16, backgroundColor: colors.tealSoft },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  searchInput: { ...type.body, flex: 1, color: colors.ink, minHeight: touch.minHeight, paddingVertical: 0 },
});
