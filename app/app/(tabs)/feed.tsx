import React, { useEffect, useMemo, useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { FlatList, Linking, Modal, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { DEFAULT_FEED_RADIUS_KM, FEED_RADII_KM, useFeed, useMeta } from "../../src/api/queries";
import { feedItemToTicket, JobTicketCard, type JobTicketItem } from "../../src/components/JobTicketCard";
import { HomeHeader } from "../../src/components/AppHeader";
import { GigSearch } from "../../src/components/GigSearch";
import { useCurrentLocation } from "../../src/lib/location";
import { useRoleMode } from "../../src/state/RoleContext";
import { colors, radii, shadows, spacing, touch } from "../../src/theme/tokens";
import { ChevronDown, ClipboardList, MapPin } from "../../src/ui/icons";
import { Button, Chip, EmptyState, ErrorState, LoadingState, Screen, Text } from "../../src/ui";
import { useT } from "../../src/i18n";

const SEARCH_PAUSE_MS = 400;

export default function FeedScreen() {
  const router = useRouter();
  const { t } = useT();
  const [category, setCategory] = useState<string | null>(null);
  // What is in the search box, and what the server was asked: it waits for a pause in typing.
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim() || null), typed.trim() ? SEARCH_PAUSE_MS : 0);
    return () => clearTimeout(timer);
  }, [typed]);
  const [radiusKm, setRadiusKm] = useState<number>(DEFAULT_FEED_RADIUS_KM);
  const [radiusOpen, setRadiusOpen] = useState(false);
  const { mode } = useRoleMode();
  const { state: loc, retry: retryLocation } = useCurrentLocation();
  const meta = useMeta();
  const coords = loc.status === "ready" ? loc.coords : null;
  const feed = useFeed(coords, category, radiusKm, search);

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

  // The app opens here; someone who was last on the Need help side goes straight there.
  if (mode === "client") return <Redirect href="/(tabs)/post" />;
  if (loc.status === "loading") return <LoadingState label={t("feed.finding")} />;
  if (loc.status === "denied") {
    return (
      <View style={styles.page}>
        <HomeHeader>
          <MyApplicationsButton />
        </HomeHeader>
        <EmptyState
          title={t("feed.locationOffTitle")}
          message={t("feed.locationOffBody")}
          actionTitle={loc.canAskAgain ? t("feed.allowLocation") : t("feed.openSettings")}
          onAction={() => (loc.canAskAgain ? void retryLocation() : void Linking.openSettings())}
        />
      </View>
    );
  }
  if (loc.status === "error") {
    return (
      <View style={styles.page}>
        <HomeHeader>
          <MyApplicationsButton />
        </HomeHeader>
        <ErrorState message={loc.message} onRetry={() => void retryLocation()} />
      </View>
    );
  }

  const categories = meta.data?.categories ?? [];
  const hasData = feed.data != null;
  const wider = FEED_RADII_KM.find((r) => r > radiusKm);

  const footer = !hasData ? null : feed.isFetchNextPageError ? (
    <View style={styles.footer}>
      <Text variant="caption" color="coralInk" style={styles.centerText}>
        {t("feed.loadMoreFailed", { reason: friendlyMessage(feed.error) })}
      </Text>
      <Button title={t("common.tryAgain")} variant="secondary" block onPress={() => void feed.fetchNextPage()} />
    </View>
  ) : feed.hasNextPage ? (
    <View style={styles.footer}>
      <Button
        title={t("feed.loadMore")}
        variant="secondary"
        block
        loading={feed.isFetchingNextPage}
        onPress={() => void feed.fetchNextPage()}
      />
    </View>
  ) : tickets.length > 0 ? (
    <Text variant="caption" color="inkMuted" style={[styles.centerText, styles.footer]}>
      {t("feed.allShown", { km: radiusKm })}
    </Text>
  ) : null;

  const openCount = hasData ? (feed.hasNextPage ? t("feed.openMore", { n: tickets.length }) : t("feed.open", { n: tickets.length })) : null;

  return (
    <View style={styles.page}>
      <HomeHeader>
        <View style={styles.headRow}>
          {/* Distance lives in the location button now, so the gigs start higher up the screen. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("feed.changeDistance", { km: radiusKm })}
            onPress={() => setRadiusOpen(true)}
            style={({ pressed }) => [styles.where, pressed && styles.pressed]}
          >
            <View style={styles.pin}>
              <MapPin color={colors.tealInk} size={18} />
            </View>
            <View>
              <Text variant="caption" color="inkMuted">
                {t("feed.gigsWithin")}
              </Text>
              <View style={styles.whereValue}>
                <Text variant="bodyStrong">{t("feed.kmOfYou", { km: radiusKm })}</Text>
                <ChevronDown color={colors.ink} size={16} />
              </View>
            </View>
          </Pressable>
          <MyApplicationsButton />
        </View>
      </HomeHeader>
      <Screen edges={[]} style={styles.screen}>
        <GigSearch text={typed} onText={setTyped} categories={categories} category={category} onCategory={setCategory} />

        <Modal visible={radiusOpen} transparent animationType="slide" onRequestClose={() => setRadiusOpen(false)}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("feed.closeDistance")}
            style={styles.backdrop}
            onPress={() => setRadiusOpen(false)}
          />
          <View style={styles.sheet} accessibilityLabel={t("feed.distanceFilter")}>
            <Text variant="title">{t("feed.distanceTitle")}</Text>
            <View style={styles.sheetChips}>
              {FEED_RADII_KM.map((r) => (
                <Chip
                  key={r}
                  label={t("feed.within", { km: r })}
                  selected={radiusKm === r}
                  onPress={() => {
                    setRadiusKm(r);
                    setRadiusOpen(false);
                  }}
                />
              ))}
            </View>
          </View>
        </Modal>

        {hasData ? (
          <View style={styles.sectionHead}>
            <Text variant="title" style={styles.sectionTitle}>
              {t("feed.startingSoon")}
            </Text>
            <Text variant="caption" color="inkMuted">
              {openCount}
            </Text>
          </View>
        ) : null}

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
                title={search ? t("feed.noMatchTitle", { q: search }) : t("feed.emptyTitle")}
                message={
                  search
                    ? t("feed.noMatchBody", { km: radiusKm })
                    : category
                    ? t("feed.emptyCategory", { km: radiusKm })
                    : t("feed.emptyAll", { km: radiusKm })
                }
                actionTitle={search ? t("feed.clearSearch") : category ? t("feed.showAll") : wider ? t("feed.lookWithin", { km: wider }) : undefined}
                onAction={search ? () => setTyped("") : category ? () => setCategory(null) : wider ? () => setRadiusKm(wider) : undefined}
              />
            }
            ListFooterComponent={footer ?? undefined}
            renderItem={({ item }) => <JobTicketCard job={item} onPress={() => router.push(`/jobs/${item.id}`)} />}
          />
        )}
      </Screen>
    </View>
  );
}

/** Applications lives under Find work, not in the bottom bar. */
function MyApplicationsButton() {
  const router = useRouter();
  const { t } = useT();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push("/applications")}
      style={({ pressed }) => [styles.myApps, pressed && styles.pressed]}
    >
      <ClipboardList color={colors.ink} size={18} />
      <Text variant="bodyStrong">{t("tabs.applications")}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.sm + 4 },
  page: { flex: 1, backgroundColor: colors.paper },
  where: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: touch.minHeight, flexShrink: 1 },
  pressed: { opacity: 0.7 },
  pin: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.tealSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  whereValue: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  headRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  myApps: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs + 2,
    minHeight: touch.minHeight,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  sectionHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: spacing.sm },
  sectionTitle: { fontSize: 20, lineHeight: 26, flexShrink: 1 },
  backdrop: { flex: 1, backgroundColor: colors.scrim },
  sheet: {
    backgroundColor: colors.paper,
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
  },
  sheetChips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  list: { gap: spacing.md, paddingBottom: spacing.xl, flexGrow: 1 },
  footer: { gap: spacing.sm, paddingVertical: spacing.md },
  centerText: { textAlign: "center" },
  banner: { paddingBottom: spacing.sm },
});
