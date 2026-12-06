import React, { useMemo, useState } from "react";
import { useRouter } from "expo-router";
import { FlatList, Linking, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { DEFAULT_FEED_RADIUS_KM, FEED_RADII_KM, useFeed, useMeta } from "../../src/api/queries";
import { feedItemToTicket, JobTicketCard, type JobTicketItem } from "../../src/components/JobTicketCard";
import { useCurrentLocation } from "../../src/lib/location";
import { colors, spacing } from "../../src/theme/tokens";
import { Button, Chip, EmptyState, ErrorState, LoadingState, Screen, Text } from "../../src/ui";

export default function FeedScreen() {
  const router = useRouter();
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

  if (loc.status === "loading") return <LoadingState label="Finding gigs near you…" />;
  if (loc.status === "denied") {
    return (
      <EmptyState
        title="Location is off for Gigssy"
        message="We use your location only to show gigs near you. It is never shared with clients."
        actionTitle={loc.canAskAgain ? "Allow location" : "Open settings"}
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
        Couldn&apos;t load more gigs. {friendlyMessage(feed.error)}
      </Text>
      <Button title="Try again" variant="secondary" onPress={() => void feed.fetchNextPage()} />
    </View>
  ) : feed.hasNextPage ? (
    <View style={styles.footer}>
      <Button
        title="Load more"
        variant="secondary"
        loading={feed.isFetchingNextPage}
        onPress={() => void feed.fetchNextPage()}
      />
    </View>
  ) : tickets.length > 0 ? (
    <Text variant="caption" color="inkMuted" style={[styles.centerText, styles.footer]}>
      That&apos;s every open gig within {radiusKm} km.
    </Text>
  ) : null;

  return (
    <Screen edges={[]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filters}
        style={styles.filterBar}
        accessibilityLabel="Category filter"
      >
        <Chip label="All" selected={category === null} onPress={() => setCategory(null)} />
        {categories.map((c) => (
          <Chip key={c.code} label={c.name} selected={category === c.code} onPress={() => setCategory(c.code)} />
        ))}
      </ScrollView>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filters}
        style={styles.filterBar}
        accessibilityLabel="Distance filter"
      >
        {FEED_RADII_KM.map((r) => (
          <Chip key={r} label={`Within ${r} km`} selected={radiusKm === r} onPress={() => setRadiusKm(r)} />
        ))}
      </ScrollView>

      {/* A failed refresh keeps the tickets already shown and says so, instead of blanking them. */}
      {hasData && feed.isRefetchError ? (
        <Text variant="caption" color="coralInk" role="alert" style={styles.banner}>
          Couldn&apos;t refresh. {friendlyMessage(feed.error)} Pull down to try again.
        </Text>
      ) : null}

      {feed.isPending ? (
        <LoadingState label="Finding gigs near you…" />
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
              title="No gigs near you yet"
              message={
                category
                  ? `Nothing in this category within ${radiusKm} km right now. Try another one.`
                  : `Nobody within ${radiusKm} km has posted a gig yet. Pull down to check again.`
              }
              actionTitle={category ? "Show all categories" : wider ? `Look within ${wider} km` : undefined}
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
