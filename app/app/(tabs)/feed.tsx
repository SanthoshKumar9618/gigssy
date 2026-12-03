import React, { useState } from "react";
import { useRouter } from "expo-router";
import { FlatList, Linking, RefreshControl, ScrollView, StyleSheet } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { useFeed, useMeta } from "../../src/api/queries";
import { JobTicketCard, type JobTicketItem } from "../../src/components/JobTicketCard";
import { useCurrentLocation } from "../../src/lib/location";
import { colors, spacing } from "../../src/theme/tokens";
import { Chip, EmptyState, ErrorState, LoadingState, Screen } from "../../src/ui";

type FeedItem = {
  job_id: string;
  title: string;
  category: string;
  pay_paise: number;
  area_label: string;
  urgency: string;
  starts_at: string;
  slots: number;
  filled_slots: number;
  distance_km: number;
  client_name: string | null;
  client_verified: boolean;
};

function toTicket(j: FeedItem): JobTicketItem {
  return {
    id: j.job_id,
    title: j.title,
    category: j.category,
    areaLabel: `${j.area_label} • ${j.distance_km.toFixed(1)} km`,
    payPaise: j.pay_paise,
    slots: j.slots,
    filledSlots: j.filled_slots,
    urgency: j.urgency === "urgent" || j.urgency === "today" ? j.urgency : "normal",
    startsAt: j.starts_at,
    clientName: j.client_name ?? "Client",
    clientVerified: j.client_verified,
  };
}

export default function FeedScreen() {
  const router = useRouter();
  const [category, setCategory] = useState<string | null>(null);
  const { state: loc, retry: retryLocation } = useCurrentLocation();
  const meta = useMeta();
  const coords = loc.status === "ready" ? loc.coords : null;
  const feed = useFeed(coords, category);

  if (loc.status === "loading") return <LoadingState label="Finding gigs near you…" />;
  if (loc.status === "denied") {
    return (
      <EmptyState
        title="Location is off for Gigssy"
        message="We use your location only to show gigs within 10 km. It is never shared with clients."
        actionTitle={loc.canAskAgain ? "Allow location" : "Open settings"}
        onAction={() => (loc.canAskAgain ? void retryLocation() : void Linking.openSettings())}
      />
    );
  }
  if (loc.status === "error") {
    return <ErrorState message={loc.message} onRetry={() => void retryLocation()} />;
  }

  const categories = meta.data?.categories ?? [];

  return (
    <Screen edges={[]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filters}
        style={styles.filterBar}
      >
        <Chip label="All" selected={category === null} onPress={() => setCategory(null)} />
        {categories.map((c) => (
          <Chip
            key={c.code}
            label={c.name}
            selected={category === c.code}
            onPress={() => setCategory(c.code)}
          />
        ))}
      </ScrollView>

      {feed.isPending ? (
        <LoadingState label="Finding gigs near you…" />
      ) : feed.isError ? (
        <ErrorState
          message={friendlyMessage(feed.error)}
          onRetry={() => void feed.refetch()}
          retrying={feed.isFetching}
        />
      ) : (
        <FlatList
          data={(feed.data.items as FeedItem[]).map(toTicket)}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={feed.isRefetching}
              onRefresh={() => void feed.refetch()}
              colors={[colors.teal]}
            />
          }
          ListEmptyComponent={
            <EmptyState
              title="No gigs near you yet"
              message={
                category
                  ? "Nothing in this category within 10 km right now. Try another one."
                  : "Nobody within 10 km has posted a gig yet. Pull down to check again."
              }
              actionTitle={category ? "Show all" : undefined}
              onAction={category ? () => setCategory(null) : undefined}
            />
          }
          renderItem={({ item }) => (
            <JobTicketCard job={item} onPress={() => router.push(`/jobs/${item.id}`)} />
          )}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  filterBar: { flexGrow: 0 },
  filters: { gap: spacing.sm, paddingBottom: spacing.sm },
  list: { gap: spacing.md, paddingBottom: spacing.xl, flexGrow: 1 },
});
