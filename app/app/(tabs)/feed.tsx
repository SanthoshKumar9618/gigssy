import React, { useMemo, useState } from "react";
import { useRouter } from "expo-router";
import { FlatList, Linking, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { DEFAULT_FEED_RADIUS_KM, FEED_RADII_KM, useFeed, useMeta } from "../../src/api/queries";
import { feedItemToTicket, JobTicketCard, type JobTicketItem } from "../../src/components/JobTicketCard";
import { useCurrentLocation } from "../../src/lib/location";
import { colors, spacing } from "../../src/theme/tokens";
import { Button, Chip, EmptyState, ErrorState, LoadingState, Screen, Text } from "../../src/ui";
import { useT } from "../../src/i18n";

export default function FeedScreen() {
  const router = useRouter();
  const { t } = useT();
  const [category, setCategory] = useState<string | null>(null);
  const [radiusKm, setRadiusKm] = useState<number>(DEFAULT_FEED_RADIUS_KM);
  const { state: loc, retry: retryLocation } = useCurrentLocation();
  const meta = useMeta();
  const coords = loc.status === "ready" ? loc.coords : null;
  const feed = useFeed(coords, category, radiusKm);

  // Pages are flattened; the keyset cursor guarantees no ticket appears on two pages, but a
  // refresh racing "load more" could still repeat one, so keep the first copy only.
  const tickets = useMemo(() => {
    const seen = new Set<string>();
    const out: JobTicketItem[] = [];
    for (const page of feed.data?.pages ?? []) {
      for (const item of page.items) {
        if (seen.has(item.job_id)) continue;
        seen.add(item.job_id);
        out.push(feedItemToTicket(item));
      }
    }
    return out;
  }, [feed.data]);

  if (loc.status === "loading") return <LoadingState label={t("feed.finding")} />;
  if (loc.status === "denied") {
    return (
      <EmptyState
        title={t("feed.locationOffTitle")}
        message={t("feed.locationOffBody")}
        actionTitle={loc.canAskAgain ? t("feed.allowLocation") : t("feed.openSettings")}
        onAction={() => (loc.canAskAgain ? void retryLocation() : void Linking.openSettings())}
      />
    );
  }
  if (loc.status === "error") {
    return <ErrorState message={loc.message} onRetry={() => void retryLocation()} />;
  }

  const categories = meta.data?.categories ?? [];
  const hasData = feed.data != null;
  const wider = FEED_RADII_KM.find((r) => r > radiusKm);

  const footer = !hasData ? null : feed.isFetchNextPageError ? (
    <View style={styles.footer}>
      <Text variant="caption" color="coralInk" style={styles.centerText}>
        {t("feed.loadMoreFailed", { reason: friendlyMessage(feed.error) })}
      </Text>
      <Button title={t("common.tryAgain")} variant="secondary" onPress={() => void feed.fetchNextPage()} />
    </View>
  ) : feed.hasNextPage ? (
    <View style={styles.footer}>
      <Button
        title={t("feed.loadMore")}
        variant="secondary"
        loading={feed.isFetchingNextPage}
        onPress={() => void feed.fetchNextPage()}
      />
    </View>
  ) : tickets.length > 0 ? (
    <Text variant="caption" color="inkMuted" style={[styles.centerText, styles.footer]}>
      {t("feed.allShown", { km: radiusKm })}
    </Text>
  ) : null;

  return (
    <Screen edges={[]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filters}
        style={styles.filterBar}
        accessibilityLabel={t("feed.categoryFilter")}
      >
        <Chip label={t("feed.all")} selected={category === null} onPress={() => setCategory(null)} />
        {categories.map((c) => (
          <Chip key={c.code} label={c.name} selected={category === c.code} onPress={() => setCategory(c.code)} />
        ))}
      </ScrollView>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filters}
        style={styles.filterBar}
        accessibilityLabel={t("feed.distanceFilter")}
      >
        {FEED_RADII_KM.map((r) => (
          <Chip key={r} label={t("feed.within", { km: r })} selected={radiusKm === r} onPress={() => setRadiusKm(r)} />
        ))}
      </ScrollView>

      {/* A failed refresh keeps the tickets already shown and says so, instead of blanking them. */}
      {hasData && feed.isRefetchError ? (
        <Text variant="caption" color="coralInk" role="alert" style={styles.banner}>
          {t("feed.refreshFailed", { reason: friendlyMessage(feed.error) })}
        </Text>
      ) : null}

      {feed.isPending ? (
        <LoadingState label={t("feed.finding")} />
      ) : !hasData ? (
        <ErrorState
          message={friendlyMessage(feed.error)}
          onRetry={() => void feed.refetch()}
          retrying={feed.isFetching}
        />
      ) : (
        <FlatList
          data={tickets}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={feed.isRefetching && !feed.isFetchingNextPage}
              onRefresh={() => void feed.refetch()}
              colors={[colors.teal]}
            />
          }
          ListEmptyComponent={
            <EmptyState
              title={t("feed.emptyTitle")}
              message={
                category
                  ? t("feed.emptyCategory", { km: radiusKm })
                  : t("feed.emptyAll", { km: radiusKm })
              }
              actionTitle={category ? t("feed.showAll") : wider ? t("feed.lookWithin", { km: wider }) : undefined}
              onAction={category ? () => setCategory(null) : wider ? () => setRadiusKm(wider) : undefined}
            />
          }
          ListFooterComponent={footer ?? undefined}
          renderItem={({ item }) => <JobTicketCard job={item} onPress={() => router.push(`/jobs/${item.id}`)} />}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  filterBar: { flexGrow: 0 },
  filters: { gap: spacing.sm, paddingBottom: spacing.sm },
  list: { gap: spacing.md, paddingBottom: spacing.xl, flexGrow: 1 },
  footer: { gap: spacing.sm, paddingVertical: spacing.md },
  centerText: { textAlign: "center" },
  banner: { paddingBottom: spacing.sm },
});
