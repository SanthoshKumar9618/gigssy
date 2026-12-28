import React, { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { type Href, useRouter } from "expo-router";
import { RefreshControl, SectionList, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useInbox } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { RefreshNote } from "../src/components/RefreshNote";
import { type InboxKind, inboxKind, inboxSections, inboxTarget, isTab, shortWhen } from "../src/lib/notifications";
import { usePullRefresh } from "../src/lib/usePullRefresh";
import { colors, fonts, radii, spacing } from "../src/theme/tokens";
import { BellRing, Check, Shield, SlidersHorizontal, Star, TriangleAlert } from "../src/ui/icons";
import { Button, Card, EmptyState, ErrorState, LoadingState, Screen, Text } from "../src/ui";
import { useT } from "../src/i18n";

/** U5: one icon and tint per kind, so alerts read at a glance (with words, not colour alone). */
const KIND_STYLE: Record<InboxKind, { Icon: typeof BellRing; bg: string; fg: string }> = {
  good: { Icon: Check, bg: colors.tealSoft, fg: colors.tealInk },
  id: { Icon: Shield, bg: colors.tealSoft, fg: colors.tealInk },
  rate: { Icon: Star, bg: colors.amberSoft, fg: colors.amberInk },
  warning: { Icon: TriangleAlert, bg: colors.coralSoft, fg: colors.coralInk },
  general: { Icon: BellRing, bg: colors.surfaceMuted, fg: colors.inkMuted },
};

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
  const pull = usePullRefresh(inbox.refetch, inbox.isRefetching);

  // Opening the inbox marks what's on screen as read.
  const unreadIds = (inbox.data?.items as InboxItem[] | undefined)?.filter((i) => !i.read).map((i) => i.id) ?? [];
  // The server then sends them back as read; what was new when you came stays marked until you leave.
  const [fresh, setFresh] = useState<string[]>([]);
  const arrived = unreadIds.filter((id) => !fresh.includes(id));
  if (arrived.length > 0) setFresh([...fresh, ...arrived]);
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
    if (!target) return;
    // A tab is already open underneath: go back to it instead of stacking a second set of tabs.
    if (isTab(target)) router.dismissTo(target as Href);
    else router.push(target as Href);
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
          <RefreshControl {...pull} colors={[colors.teal]} />
        }
        renderSectionHeader={({ section }) => (
          <Text variant="label" color="inkMuted" style={styles.section}>
            {section.key === "today" ? t("inbox.today") : t("inbox.earlier")}
          </Text>
        )}
        ListFooterComponent={
          <Button
            title={t("profile.notificationSettings")}
            variant="secondary"
            block
            icon={<SlidersHorizontal color={colors.ink} size={18} />}
            onPress={() => router.push("/notification-settings")}
          />
        }
        ListEmptyComponent={<EmptyState title={t("inbox.emptyTitle")} message={t("inbox.emptyBody")} />}
        renderItem={({ item }) => {
          const isNew = fresh.includes(item.id);
          const k = KIND_STYLE[inboxKind(item.type)];
          return (
            <Card
              onPress={inboxTarget(item) ? () => open(item) : undefined}
              style={styles.item}
            >
              <View style={styles.row}>
                <View style={[styles.icon, { backgroundColor: k.bg }]}>
                  <k.Icon color={k.fg} size={21} />
                </View>
                <View style={styles.flex}>
                  <Text variant="bodyStrong" style={isNew ? styles.bold : null}>
                    {item.title}
                  </Text>
                  <Text variant="caption" color="inkMuted">
                    {item.body}
                  </Text>
                  {item.created_at ? (
                    <Text variant="caption" color="inkMuted">
                      {shortWhen(item.created_at)}
                    </Text>
                  ) : null}
                </View>
                {/* A dot and a bolder title; screen readers hear "New". */}
                {isNew ? <View accessible accessibilityLabel={t("inbox.new")} style={styles.dot} /> : null}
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
  section: { paddingTop: spacing.xs },
  item: { padding: 14, borderRadius: 20 },
  bold: { fontFamily: fonts.sansBold },
  row: { flexDirection: "row", gap: spacing.sm + 4, alignItems: "flex-start" },
  flex: { flex: 1, gap: 2 },
  icon: { width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  dot: { width: 9, height: 9, marginTop: 6, borderRadius: radii.pill, backgroundColor: colors.amber },
});
