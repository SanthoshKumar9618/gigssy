import React, { useState } from "react";
import { type Href, useRouter } from "expo-router";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { useDrafts, useFavourites, useMeta, useMyGigPages } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import type { Schemas } from "../../src/api/types";
import { HomeHeader } from "../../src/components/AppHeader";
import { CategoryGrid } from "../../src/components/CategoryTiles";
import { IdCheckCard } from "../../src/components/IdCheckCard";
import { RefreshNote } from "../../src/components/RefreshNote";
import { formatStart } from "../../src/lib/format";
import { canPostAgain, postAgainHref } from "../../src/lib/drafts";
import { heldUntil, isHeld } from "../../src/lib/invites";
import { mapReady } from "../../src/lib/mapKit";
import { filterMyPosts, jobStatusInfo, needsDecision, type MyPostsFilter } from "../../src/lib/postJob";
import { ALL, newGigHref } from "../../src/lib/readyJobs";
import { usePullRefresh } from "../../src/lib/usePullRefresh";
import { useSide } from "../../src/state/RoleContext";
import { colors, fonts, radii, spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, EmptyState, ErrorState, Screen, Segmented, SkeletonList, Text } from "../../src/ui";
import { ChevronRight, FileText, MapPinned, RotateCcw, Sparkles, Star } from "../../src/ui/icons";
import { type StringKey, useT } from "../../src/i18n";

type MyJob = Schemas["MyJobOut"];

const FILTERS: { code: MyPostsFilter; label: StringKey }[] = [
  { code: "active", label: "apps.active" },
  { code: "past", label: "apps.past" },
  { code: "all", label: "posts.all" },
];

/**
 * The client's home, "My gigs" (UI redesign U2, 11 Dec 2026). First what needs a decision
 * (applicants waiting), then "What do you need?" to post a common job, then each gig with its numbers: filled, to review, unlocked. A gig
 * nobody has applied to yet offers a boost instead. Posting is the round button in the bottom bar.
 */
export default function MyGigsScreen() {
  const router = useRouter();
  const { t } = useT();
  useSide("client");
  const jobs = useMyGigPages();
  // A gig can move between two pages while they load: shown once.
  const gigs = jobs.data && [...new Map(jobs.data.pages.flat().map((j) => [j.job_id, j])).values()];
  const drafts = useDrafts();
  const favourites = useFavourites();
  const pull = usePullRefresh(() => Promise.all([jobs.refetch(), drafts.refetch(), favourites.refetch()]), jobs.isRefetching);
  const [filter, setFilter] = useState<MyPostsFilter>("active");
  const shown = filterMyPosts(gigs ?? [], filter);
  const active = filterMyPosts(gigs ?? [], "active").length;
  // Live gigs come first, so all of them are here once a past gig or the end was loaded.
  const allActive = !jobs.hasNextPage || active < (gigs?.length ?? 0);
  const more = jobs.hasNextPage && !(filter === "active" && allActive);
  const decision = gigs ? needsDecision(gigs) : { top: null, more: 0 };

  const header = (
    <View style={styles.listHead}>
      {jobs.data && !jobs.isFetchNextPageError ? <RefreshNote query={jobs} /> : null}
      <IdCheckCard side="client" />
      {decision.top ? <DecisionCard job={decision.top} more={decision.more} /> : null}
      <NeedTiles />
      {/* Also when they couldn't be loaded: the page behind it says so. */}
      {drafts.data?.length || failedToLoad(drafts) ? <DraftsRow count={drafts.data?.length} /> : null}
      {favourites.data?.length ? <FavouritesRow count={favourites.data.length} /> : null}
      {mapReady() ? <WorkersMapRow /> : null}
      {/* Nothing posted yet: nothing to filter. */}
      {gigs?.length ? (
        <Segmented<MyPostsFilter>
          options={FILTERS.map((f) => ({ code: f.code, label: f.code === "active" && active > 0 && allActive ? `${t(f.label)} · ${active}` : t(f.label) }))}
          value={filter}
          onChange={setFilter}
        />
      ) : null}
    </View>
  );
  const footer = more ? (
    <View style={styles.footer}>
      {jobs.isFetchNextPageError ? (
        <Text variant="caption" color="coralInk" role="alert" style={styles.center}>
          {t("feed.loadMoreFailed", { reason: friendlyMessage(jobs.error) })}
        </Text>
      ) : null}
      <Button
        title={t(jobs.isFetchNextPageError ? "common.tryAgain" : "feed.loadMore")}
        variant="secondary"
        block
        loading={jobs.isFetchingNextPage}
        onPress={() => void jobs.fetchNextPage()}
      />
    </View>
  ) : undefined;

  return (
    <View style={styles.page}>
      <HomeHeader />
      <Screen edges={[]}>
        {jobs.isPending ? (
          <SkeletonList label={t("posts.loading")} />
        ) : failedToLoad(jobs) ? (
          <ErrorState
            message={friendlyMessage(jobs.error)}
            onRetry={() => void jobs.refetch()}
            retrying={jobs.isFetching}
          />
        ) : (
          <FlatList
            data={shown}
            keyExtractor={(j) => j.job_id}
            contentContainerStyle={styles.list}
            ListHeaderComponent={header}
            ListFooterComponent={footer}
            refreshControl={
              <RefreshControl {...pull} colors={[colors.teal]} />
            }
            ListEmptyComponent={
              more ? undefined : gigs?.length === 0 ? (
                <EmptyState
                  title={t("posts.emptyTitle")}
                  message={t("posts.emptyBody")}
                  actionTitle={t("posts.new")}
                  onAction={() => router.push("/jobs/new")}
                />
              ) : (
                <EmptyState
                  title={filter === "active" ? t("posts.noActiveTitle") : t("posts.noPastTitle")}
                  message={filter === "active" ? t("posts.noActiveBody") : t("posts.noPastBody")}
                />
              )
            }
            renderItem={({ item }) => <GigCard job={item} />}
          />
        )}
      </Screen>
    </View>
  );
}

/** Starts a gig with its category picked. Without the categories (no network) it stays away: the round button still posts. */
function NeedTiles() {
  const router = useRouter();
  const { t } = useT();
  const categories = useMeta().data?.categories ?? [];
  if (categories.length === 0) return null;
  const open = (code: string) => router.push(newGigHref(code) as Href);
  return (
    <View style={styles.need}>
      <Text variant="heading" style={styles.strong}>
        {t("home.need")}
      </Text>
      <CategoryGrid categories={categories} onPick={open} onAll={() => open(ALL)} />
    </View>
  );
}

/** Forms saved half way (6.4). */
function DraftsRow({ count }: { count?: number }) {
  const router = useRouter();
  const { t } = useT();
  return (
    <Card onPress={() => router.push("/jobs/drafts" as never)}>
      <View style={styles.mapRow}>
        <FileText color={colors.amberInk} size={22} />
        <View style={styles.flex}>
          <Text variant="bodyStrong">{count ? t("drafts.row", { n: count }) : t("hdr.drafts")}</Text>
          <Text variant="caption" color="inkMuted">
            {t("drafts.rowBody")}
          </Text>
        </View>
        <ChevronRight color={colors.inkFaint} size={20} />
      </View>
    </Card>
  );
}

/** Shown once there is somebody in it (6.8); Profile always has the way in. */
function FavouritesRow({ count }: { count: number }) {
  const router = useRouter();
  const { t } = useT();
  return (
    <Card onPress={() => router.push("/favourites" as never)}>
      <View style={styles.mapRow}>
        <Star color={colors.amberInk} size={22} />
        <View style={styles.flex}>
          <Text variant="bodyStrong">{t("fav.row", { n: count })}</Text>
          <Text variant="caption" color="inkMuted">
            {t("fav.sub")}
          </Text>
        </View>
        <ChevronRight color={colors.inkFaint} size={20} />
      </View>
    </Card>
  );
}

/** Hidden in Expo Go and in builds without a map: a door to an empty page helps nobody. */
function WorkersMapRow() {
  const router = useRouter();
  const { t } = useT();
  return (
    <Card onPress={() => router.push("/workers-map")}>
      <View style={styles.mapRow}>
        <MapPinned color={colors.tealInk} size={22} />
        <View style={styles.flex}>
          <Text variant="bodyStrong">{t("wmap.open")}</Text>
          <Text variant="caption" color="inkMuted">
            {t("wmap.openBody")}
          </Text>
        </View>
        <ChevronRight color={colors.inkFaint} size={20} />
      </View>
    </Card>
  );
}

function DecisionCard({ job, more }: { job: MyJob; more: number }) {
  const router = useRouter();
  const { t } = useT();
  const n = job.pending ?? 0;
  return (
    <View style={styles.decision} accessibilityRole="summary">
      <View style={styles.decisionLabel}>
        <Sparkles color={colors.amberInk} size={14} />
        <Text variant="label" color="amberInk">
          {t("home.decisionLabel")}
        </Text>
      </View>
      <Text variant="heading" style={styles.strong}>
        {n === 1 ? t("home.decisionOne", { title: job.title }) : t("home.decisionMany", { n, title: job.title })}
      </Text>
      {more > 0 ? (
        <Text variant="caption" color="amberInk">
          {more === 1 ? t("home.decisionMoreOne") : t("home.decisionMore", { n: more })}
        </Text>
      ) : null}
      <Button title={t("home.review")} variant="secondary" style={styles.review} onPress={() => router.push(`/applicants/${job.job_id}` as never)} />
    </View>
  );
}

function GigCard({ job }: { job: MyJob }) {
  const router = useRouter();
  const { t } = useT();
  const status = jobStatusInfo(job.status, job.starts_at);
  const pending = job.pending ?? 0;
  const unlocked = job.unlocked ?? 0;
  const when = formatStart(job.starts_at);
  const nobodyYet = job.status === "open" && job.interested === 0;
  const held = job.status === "open" && isHeld(job.public_from) ? heldUntil(job.public_from) : null;
  const over = !["open", "filled", "in_progress"].includes(job.status);
  const hidden = !!job.hidden && !over; // by staff (A6)
  return (
    <Card onPress={() => router.push(`/jobs/${job.job_id}`)}>
      <View style={styles.cardTop}>
        <Text variant="heading" style={[styles.cardTitle, styles.strong]}>
          {job.title}
        </Text>
        <Badge label={status.label} tone={status.tone} />
      </View>
      <Text variant="caption" color="inkMuted">
        {job.area_label ? `${when} · ${job.area_label}` : when}
      </Text>
      {hidden ? (
        <Text variant="caption" color="amberInk">
          {t("job.hiddenByStaff")}
        </Text>
      ) : null}
      {held ? (
        <Text variant="caption" color="amberInk">
          {t("inv.heldUntil", { time: held })}
        </Text>
      ) : null}
      {nobodyYet && (held || hidden) ? null : nobodyYet ? (
        <>
          <Text variant="caption" color="inkMuted">
            {t("home.noApplicants")}
          </Text>
          <Button
            title={t("home.boost")}
            variant="secondary"
            block
            icon={<Sparkles color={colors.ink} size={16} />}
            onPress={() => router.push(`/boost/${job.job_id}`)}
          />
        </>
      ) : over ? (
        // Nothing to decide any more: one line.
        <Text variant="caption" color="inkMuted">
          {t("posts.filled", { filled: job.filled_slots, slots: job.slots, applied: job.interested })}
        </Text>
      ) : (
        <View style={styles.stats} accessibilityLabel={t("posts.filled", { filled: job.filled_slots, slots: job.slots, applied: job.interested })}>
          <Stat value={`${job.filled_slots}/${job.slots}`} label={t("home.statFilled")} />
          <Stat value={String(pending)} label={t("home.statToReview")} tone={pending > 0 ? "amber" : undefined} />
          <Stat value={String(unlocked)} label={t("home.statUnlocked")} tone={unlocked > 0 ? "teal" : undefined} />
        </View>
      )}
      {canPostAgain(job) ? (
        <Button
          title={t("posts.again")}
          accessibilityLabel={`${t("posts.again")}: ${job.title}`}
          variant="secondary"
          block
          icon={<RotateCcw color={colors.ink} size={16} />}
          onPress={() => router.push(postAgainHref(job.job_id) as Href)}
        />
      ) : null}
    </Card>
  );
}

/** Coloured only when there is something to see: people waiting, contacts unlocked. */
function Stat({ value, label, tone }: { value: string; label: string; tone?: "amber" | "teal" }) {
  const bg = tone === "amber" ? colors.amberSoft : tone === "teal" ? colors.tealSoft : colors.paper;
  return (
    <View style={[styles.stat, { backgroundColor: bg }]}>
      <Text variant="money" color={tone === "amber" ? "amberInk" : tone === "teal" ? "tealInk" : "ink"} style={styles.statValue}>
        {value}
      </Text>
      <Text variant="caption" color="inkMuted">
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { gap: spacing.sm },
  center: { textAlign: "center" },
  page: { flex: 1, backgroundColor: colors.paper },
  strong: { fontFamily: fonts.sansBold },
  list: { gap: spacing.md, paddingBottom: spacing.xl, flexGrow: 1 },
  listHead: { gap: spacing.md },
  need: { gap: spacing.sm },
  decisionLabel: { flexDirection: "row", alignItems: "center", gap: 6 },
  review: { alignSelf: "flex-end", borderColor: colors.surface },
  decision: {
    gap: spacing.sm + 2,
    padding: spacing.md + 2,
    borderRadius: radii.card,
    backgroundColor: colors.amberSoft,
  },
  cardTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.sm },
  cardTitle: { flex: 1 },
  flex: { flex: 1 },
  mapRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  stats: { flexDirection: "row", gap: spacing.sm },
  stat: { flex: 1, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14 },
  statValue: { fontFamily: fonts.mono, fontSize: 18, lineHeight: 24 },
});
