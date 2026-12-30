import React, { useEffect, useMemo, useState } from "react";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { FlatList, Modal, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { DEFAULT_FEED_RADIUS_KM, FEED_RADII_KM, useFeed, useMe, useMeta } from "../../src/api/queries";
import { feedItemToTicket, JobTicketCard, type JobTicketItem } from "../../src/components/JobTicketCard";
import { HomeHeader } from "../../src/components/AppHeader";
import { CategoryStrip } from "../../src/components/CategoryStrip";
import { FilterSheet } from "../../src/components/FilterSheet";
import { GigSearch } from "../../src/components/GigSearch";
import { IdCheckCard } from "../../src/components/IdCheckCard";
import { PermissionIntro } from "../../src/components/PermissionIntro";
import { JobMap } from "../../src/components/maps/JobMap";
import { WorkFilter } from "../../src/components/maps/WorkFilter";
import { filterCount, type GigFilters } from "../../src/lib/gigFilters";
import { openAppSettings } from "../../src/lib/links";
import { useCurrentLocation } from "../../src/lib/location";
import { usePullRefresh } from "../../src/lib/usePullRefresh";
import { useRoleMode } from "../../src/state/RoleContext";
import { colors, fonts, radii, shadows, spacing, touch } from "../../src/theme/tokens";
import { ChevronDown, MapPin } from "../../src/ui/icons";
import { Button, Chip, EmptyState, ErrorState, LoadingState, Screen, Segmented, SkeletonList, Text } from "../../src/ui";
import { useT } from "../../src/i18n";

const SEARCH_PAUSE_MS = 400;

export default function FeedScreen() {
  const router = useRouter();
  const { t } = useT();
  const [only, setOnly] = useState<GigFilters>({ categories: [], radiusKm: DEFAULT_FEED_RADIUS_KM, starts: null, minPay: null });
  const { categories: picked, radiusKm } = only;
  const change = (part: Partial<GigFilters>) => setOnly((f) => ({ ...f, ...part }));
  const pick = (code: string | null) => change({ categories: code ? [code] : [] });
  const [filtersOpen, setFiltersOpen] = useState(false);
  // What is in the search box, and what the server was asked: it waits for a pause in typing.
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim() || null), typed.trim() ? SEARCH_PAUSE_MS : 0);
    return () => clearTimeout(timer);
  }, [typed]);
  const [radiusOpen, setRadiusOpen] = useState(false);
  // In the address, not in state: the Nearby button in the bottom bar opens the map too.
  const { view } = useLocalSearchParams<{ view?: string }>();
  const onMap = view === "map";
  const [mySkills, setMySkills] = useState(true);
  const skills = useMe().data?.skills ?? [];
  const { mode } = useRoleMode();
  const { state: loc, retry: retryLocation } = useCurrentLocation();
  const meta = useMeta();
  const coords = loc.status === "ready" ? loc.coords : null;
  const feed = useFeed(coords, only, search);
  const pull = usePullRefresh(feed.refetch, feed.isRefetching && !feed.isFetchingNextPage);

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
  if (loc.status === "ask") {
    return (
      <View style={styles.page}>
        <HomeHeader />
        <PermissionIntro
          Icon={MapPin}
          tone="teal"
          title={t("askLoc.title")}
          body={t("feed.locationOffBody")}
          points={[t("askLoc.p1"), t("askLoc.p2"), t("askLoc.p3")]}
          actionTitle={t("feed.allowLocation")}
          onAction={() => void retryLocation()}
        />
      </View>
    );
  }
  if (loc.status === "denied") {
    return (
      <View style={styles.page}>
        <HomeHeader />
        <EmptyState
          title={t("feed.locationOffTitle")}
          message={t("feed.locationOffBody")}
          actionTitle={loc.canAskAgain ? t("feed.allowLocation") : t("feed.openSettings")}
          onAction={() => (loc.canAskAgain ? void retryLocation() : openAppSettings())}
        />
      </View>
    );
  }
  if (loc.status === "error") {
    return (
      <View style={styles.page}>
        <HomeHeader />
        <ErrorState message={loc.message} onRetry={() => void retryLocation()} />
      </View>
    );
  }

  const categories = meta.data?.categories ?? [];
  const narrowed = only.starts !== null || only.minPay !== null;
  const clearFilters = () => change({ categories: [], starts: null, minPay: null });
  // A chosen category or typed words say what the person wants; their skills only fill the gap.
  const bySkills = mySkills && picked.length === 0 && search === null && skills.length > 0;
  const showAllWork = () => {
    pick(null);
    setMySkills(false);
  };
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

  // Scrolls away with the gigs, so a small phone still shows whole cards.
  const listTop = (
    <View style={styles.listTop}>
      <IdCheckCard side="freelancer" />
      <CategoryStrip categories={categories} skills={skills} selected={picked} onSelect={pick} />
      <View style={styles.sectionHead}>
        <View style={styles.sectionWords}>
          <Text variant="title" style={styles.sectionTitle}>
            {t("feed.startingSoon")}
          </Text>
          {openCount ? (
            <Text variant="caption" color="inkMuted">
              {openCount}
            </Text>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("feed.changeDistance", { km: radiusKm })}
          onPress={() => setRadiusOpen(true)}
          hitSlop={spacing.xs}
          style={({ pressed }) => [styles.where, pressed && styles.pressed]}
        >
          <MapPin color={colors.amberInk} size={14} />
          <Text variant="caption" style={styles.whereText}>
            {t("feed.within", { km: radiusKm })}
          </Text>
          <ChevronDown color={colors.ink} size={14} />
        </Pressable>
      </View>
      {/* A failed refresh keeps the tickets already shown and says so, instead of blanking them. */}
      {hasData && feed.isRefetchError ? (
        <Text variant="caption" color="coralInk" role="alert">
          {t("feed.refreshFailed", { reason: friendlyMessage(feed.error) })}
        </Text>
      ) : null}
    </View>
  );

  return (
    <View style={styles.page}>
      <HomeHeader>
        <GigSearch
          text={typed}
          onText={setTyped}
          filters={filterCount(onMap ? { ...only, radiusKm: DEFAULT_FEED_RADIUS_KM } : only, DEFAULT_FEED_RADIUS_KM)}
          onFilters={() => setFiltersOpen(true)}
        />
      </HomeHeader>
      {filtersOpen && coords ? (
        <FilterSheet
          value={only}
          coords={coords}
          search={search}
          categories={categories}
          onMap={onMap}
          onApply={(next) => {
            setOnly(next);
            setFiltersOpen(false);
          }}
          onClose={() => setFiltersOpen(false)}
        />
      ) : null}
      <Screen edges={[]} style={styles.screen}>
        {/* Nearby in the bottom bar opens the map; this is the way back, also where no map can be drawn. */}
        {onMap ? (
          <Segmented
            options={[
              { code: "list", label: t("feed.list") },
              { code: "map", label: t("feed.map") },
            ]}
            value="map"
            onChange={(shape) => router.setParams({ view: shape === "map" ? "map" : undefined })}
          />
        ) : null}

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
                    change({ radiusKm: r });
                    setRadiusOpen(false);
                  }}
                />
              ))}
            </View>
          </View>
        </Modal>

        {onMap && coords ? (
          <View style={styles.map}>
            {categories.length > 0 ? (
              <WorkFilter
                categories={categories}
                skills={search === null ? skills : []}
                bySkills={bySkills}
                picked={picked}
                onAll={showAllWork}
                onSkills={() => {
                  pick(null);
                  setMySkills(true);
                }}
                onCategory={pick}
              />
            ) : null}
            <View style={styles.mapBox}>
              <JobMap
                start={coords}
                categories={picked.length > 0 ? picked : bySkills ? skills : null}
                search={search}
                starts={only.starts}
                minPay={only.minPay}
                onAllWork={
                  picked.length > 0 || bySkills || narrowed
                    ? () => {
                        clearFilters();
                        setMySkills(false);
                      }
                    : undefined
                }
              />
            </View>
          </View>
        ) : (
          <>
            {feed.isPending ? (
              <>
                {listTop}
                <SkeletonList label={t("feed.finding")} />
              </>
            ) : !hasData ? (
              <>
                {listTop}
                <ErrorState
                  message={friendlyMessage(feed.error)}
                  onRetry={() => void feed.refetch()}
                  retrying={feed.isFetching}
                />
              </>
            ) : (
              <FlatList
                data={tickets}
                keyExtractor={(item) => item.id}
                style={styles.listBox}
                contentContainerStyle={styles.list}
                keyboardShouldPersistTaps="handled"
                refreshControl={
                  <RefreshControl {...pull} colors={[colors.teal]} />
                }
                ListHeaderComponent={listTop}
                ListEmptyComponent={
                  <EmptyState
                    title={
                      search ? t("feed.noMatchTitle", { q: search }) : narrowed ? t("filters.noneTitle") : t("feed.emptyTitle")
                    }
                    message={
                      search
                        ? t(narrowed ? "filters.noneSearch" : "feed.noMatchBody", { km: radiusKm })
                        : narrowed
                        ? t("filters.noneBody", { km: radiusKm })
                        : picked.length > 0
                        ? t("feed.emptyCategory", { km: radiusKm })
                        : t("feed.emptyAll", { km: radiusKm })
                    }
                    actionTitle={narrowed ? t("filters.clear") : search ? t("feed.clearSearch") : picked.length > 0 ? t("feed.showAll") : wider ? t("feed.lookWithin", { km: wider }) : undefined}
                    onAction={narrowed ? clearFilters : search ? () => setTyped("") : picked.length > 0 ? () => pick(null) : wider ? () => change({ radiusKm: wider }) : undefined}
                  />
                }
                ListFooterComponent={footer ?? undefined}
                renderItem={({ item }) => <JobTicketCard job={item} onPress={() => router.push(`/jobs/${item.id}`)} />}
              />
            )}
          </>
        )}
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.sm + 4 },
  page: { flex: 1, backgroundColor: colors.paper },
  where: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    minHeight: touch.minHeight - 2 * spacing.xs, // plus the hit slop: a full-size target
    paddingHorizontal: spacing.sm + 4,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  whereText: { fontFamily: fonts.sansSemi },
  pressed: { opacity: 0.7 },
  listTop: { gap: spacing.md },
  sectionWords: { flexShrink: 1 },
  sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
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
  map: { flex: 1, gap: spacing.sm },
  // To the screen edges: the padding around the lists only makes a map smaller.
  mapBox: { flex: 1, marginHorizontal: -spacing.md, marginBottom: -spacing.md },
  // Edge to edge, or the list would cut off the category row and the card shadows.
  listBox: { marginHorizontal: -spacing.md },
  list: { gap: spacing.md, paddingHorizontal: spacing.md, paddingBottom: spacing.xl, flexGrow: 1 },
  footer: { gap: spacing.sm, paddingVertical: spacing.md },
  centerText: { textAlign: "center" },
});
