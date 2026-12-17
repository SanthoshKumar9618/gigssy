import React, { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { type Href, useRouter } from "expo-router";
import { RefreshControl, SectionList, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useInbox } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { RefreshNote } from "../src/components/RefreshNote";
import { type InboxKind, inboxKind, inboxSections, inboxTarget, shortWhen } from "../src/lib/notifications";
import { colors, radii, spacing } from "../src/theme/tokens";
import { BellRing, CircleCheck, SlidersHorizontal, Star, TriangleAlert } from "../src/ui/icons";
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, Screen, Text } from "../src/ui";

/** U5: one icon and tint per kind, so alerts read at a glance (with words, not colour alone). */
const KIND_STYLE: Record<InboxKind, { Icon: typeof BellRing; bg: string; fg: string }> = {
  good: { Icon: CircleCheck, bg: colors.tealSoft, fg: colors.tealInk },
  rate: { Icon: Star, bg: colors.amberSoft, fg: colors.amberInk },
  warning: { Icon: TriangleAlert, bg: colors.coralSoft, fg: colors.coralInk },
  general: { Icon: BellRing, bg: colors.surfaceMuted, fg: colors.inkMuted },
};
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
      <SectionList
        sections={inboxSections(inbox.data.items as InboxItem[]).map((sec) => ({ ...sec, data: sec.items }))}
        keyExtractor={(i) => i.id}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        refreshControl={
          <RefreshControl refreshing={inbox.isRefetching} onRefresh={() => void inbox.refetch()} colors={[colors.teal]} />
        }
        renderSectionHeader={({ section }) => (
          <Text variant="label" color="inkMuted" style={styles.section}>
            {section.key === "today" ? t("inbox.today") : t("inbox.earlier")}
          </Text>
        )}
        ListFooterComponent={
          <Button
            title={t("profile.notificationSettings")}
            variant="ghost"
            block
            icon={<SlidersHorizontal color={colors.ink} size={18} />}
            onPress={() => router.push("/notification-settings")}
          />
        }
        ListEmptyComponent={<EmptyState title={t("inbox.emptyTitle")} message={t("inbox.emptyBody")} />}
        renderItem={({ item }) => {
          const k = KIND_STYLE[inboxKind(item.type)];
          return (
            <Card
              onPress={inboxTarget(item) ? () => open(item) : undefined}
              style={[styles.item, !item.read ? styles.unread : null]}
            >
              <View style={styles.row}>
                <View style={[styles.icon, { backgroundColor: k.bg }]}>
                  <k.Icon color={k.fg} size={18} />
                </View>
                <View style={styles.flex}>
                  <View style={styles.titleRow}>
                    <Text variant="bodyStrong" style={styles.flex}>
                      {item.title}
                    </Text>
                    {item.created_at ? (
                      <Text variant="caption" color="inkMuted">
                        {shortWhen(item.created_at)}
                      </Text>
                    ) : null}
                  </View>
                  <Text variant="caption" color="inkMuted">
                    {item.body}
                  </Text>
                  {!item.read ? <Badge label={t("inbox.new")} tone="teal" /> : null}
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
  list: { gap: spacing.sm, paddingBottom: spacing.xl, flexGrow: 1 },
  section: { paddingTop: spacing.md, paddingBottom: spacing.xs },
  item: { padding: spacing.md },
  row: { flexDirection: "row", gap: spacing.md, alignItems: "flex-start" },
  titleRow: { flexDirection: "row", gap: spacing.sm, alignItems: "flex-start" },
  flex: { flex: 1, gap: 2 },
  icon: { width: 36, height: 36, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
  // Cards lost their border in Visual system v2, so unread alerts get a soft teal fill
  // (plus the "New" pill, so colour isn't the only sign).
  unread: { backgroundColor: colors.tealSoft },
});
