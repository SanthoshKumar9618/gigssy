import React, { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { type Href, useRouter } from "expo-router";
import { FlatList, RefreshControl, StyleSheet } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useInbox } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { RefreshNote } from "../src/components/RefreshNote";
import { formatUtcToIst } from "../src/lib/format";
import { inboxTarget } from "../src/lib/notifications";
import { colors, spacing } from "../src/theme/tokens";
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, Screen, Text } from "../src/ui";
import { useT } from "../src/i18n";

type InboxItem = {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, string>;
  read: boolean;
  created_at: string | null;
};

export default function InboxScreen() {
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  const inbox = useInbox();

  // Opening the inbox marks what's on screen as read.
  const unreadIds = (inbox.data?.items as InboxItem[] | undefined)?.filter((i) => !i.read).map((i) => i.id) ?? [];
  const unreadKey = unreadIds.join(",");
  useEffect(() => {
    if (!unreadKey) return;
    api
      .post("/v1/inbox/read", { body: { item_ids: unreadKey.split(",") } })
      .then(() => queryClient.invalidateQueries({ queryKey: queryKeys.inbox }))
      .catch(() => undefined);
  }, [unreadKey, queryClient]);

  if (inbox.isPending) return <LoadingState label={t("inbox.loading")} />;
  if (failedToLoad(inbox)) {
    return <ErrorState message={friendlyMessage(inbox.error)} onRetry={() => void inbox.refetch()} retrying={inbox.isFetching} />;
  }

  function open(item: InboxItem) {
    const target = inboxTarget(item);
    if (target) router.push(target as Href);
  }

  return (
    <Screen>
      <RefreshNote query={inbox} />
      <FlatList
        data={inbox.data.items as InboxItem[]}
        keyExtractor={(i) => i.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={inbox.isRefetching} onRefresh={() => void inbox.refetch()} colors={[colors.teal]} />
        }
        ListHeaderComponent={
          <Button title={t("profile.notificationSettings")} variant="ghost" onPress={() => router.push("/notification-settings")} />
        }
        ListEmptyComponent={<EmptyState title={t("inbox.emptyTitle")} message={t("inbox.emptyBody")} />}
        renderItem={({ item }) => (
          <Card
            onPress={inboxTarget(item) ? () => open(item) : undefined}
            style={!item.read ? styles.unread : undefined}
          >
            {!item.read ? <Badge label={t("inbox.new")} tone="teal" /> : null}
            <Text variant="bodyStrong">{item.title}</Text>
            <Text variant="caption" color="inkMuted">
              {item.body}
            </Text>
            {item.created_at ? (
              <Text variant="caption" color="inkMuted">
                {formatUtcToIst(item.created_at)}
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
  // Cards lost their border in Visual system v2, so unread alerts get a soft teal fill
  // (plus the "New" pill, so colour isn't the only sign).
  unread: { backgroundColor: colors.tealSoft },
});
