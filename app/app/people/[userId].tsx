import React from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { usePresence } from "../../src/api/presence";
import { REVIEWS_LIMIT, useFavourites, useMe, useMeta, usePublicProfile, useUserRatings, type Review } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { PresenceLine } from "../../src/components/PresenceLine";
import { StatTile } from "../../src/components/StatTile";
import { useT } from "../../src/i18n";
import { formatDay } from "../../src/lib/format";
import { inviteHref } from "../../src/lib/invites";
import { shareText } from "../../src/lib/links";
import { reportHref } from "../../src/lib/safety";
import { myProfileText } from "../../src/lib/share";
import { istDateKey } from "../../src/lib/time";
import { colors, fonts, radii, spacing } from "../../src/theme/tokens";
import { Avatar, Badge, Button, Card, ErrorState, LoadingState, Screen, Text, TextLink } from "../../src/ui";

/**
 * What anyone on Gigssy can see about a person (step 6.1): badges, numbers and the reviews others
 * wrote. Your own page is the same one, so you see exactly what they see. No phone number, no
 * address and no no-show count: the public API doesn't send them.
 */
export default function PersonScreen() {
  const { t } = useT();
  const router = useRouter();
  const { userId, jobId } = useLocalSearchParams<{ userId: string; jobId?: string }>();
  const me = useMe().data;
  const cities = useMeta().data?.cities;
  const profile = usePublicProfile(userId);
  const seen = usePresence([userId]).get(userId);
  const favourite = useFavourites().data?.some((f) => f.user_id === userId);

  if (profile.isPending) return <LoadingState label={t("common.loading")} />;
  if (failedToLoad(profile)) {
    return (
      <ErrorState message={friendlyMessage(profile.error)} onRetry={() => void profile.refetch()} retrying={profile.isFetching} />
    );
  }
  const p = profile.data;
  const city = p.home_city_code ? (cities?.find((c) => c.code === p.home_city_code)?.name ?? p.home_city_code) : null;
  return (
    <Screen scroll edges={[]}>
      <View style={styles.head}>
        <Avatar name={p.display_name} url={p.avatar_url} size={72} />
        <View style={styles.headText}>
          <Text variant="title" accessibilityRole="header">
            {p.display_name}
          </Text>
          {city ? (
            <Text variant="caption" color="inkMuted">
              {city}
            </Text>
          ) : null}
          <PresenceLine presence={seen} />
          <View style={styles.badges}>
            {p.available_today ? <Badge label={t("avail.freeToday")} tone="teal" /> : null}
            {p.id_verified ? <Badge label={t("job.idVerified")} tone="teal" /> : null}
          </View>
        </View>
      </View>

      <View style={styles.stats}>
        <StatTile value={String(p.jobs_done)} label={t("profile.statGigs")} />
        <StatTile value={p.rating_avg != null ? p.rating_avg.toFixed(1) : "–"} label={t("profile.statRating")} color="amberInk" />
        <StatTile value={String(p.rating_count)} label={t("profile.statRatings")} />
      </View>

      {favourite ? <Button title={t("fav.inviteToGig")} block onPress={() => router.push(inviteHref([userId]) as never)} /> : null}

      {me?.user_id === userId ? (
        <Button title={t("share.myProfile")} variant="secondary" block onPress={() => shareText(myProfileText(p, city))} />
      ) : null}

      <Reviews userId={userId} />

      {me && me.user_id !== userId ? (
        <TextLink
          title={t("job.reportBlock")}
          color="inkMuted"
          onPress={() => router.push(reportHref(userId, p.display_name, jobId) as never)}
        />
      ) : null}
    </Screen>
  );
}

function Reviews({ userId }: { userId: string }) {
  const { t } = useT();
  const ratings = useUserRatings(userId);
  if (ratings.isPending) return <LoadingState label={t("person.loadingReviews")} />;
  if (failedToLoad(ratings)) {
    return (
      <ErrorState message={friendlyMessage(ratings.error)} onRetry={() => void ratings.refetch()} retrying={ratings.isFetching} />
    );
  }
  const { count, items } = ratings.data;
  return (
    <>
      <Text variant="label" color="inkMuted" accessibilityRole="header">
        {t("person.reviews")}
      </Text>
      {items.length === 0 ? (
        <Card>
          <Text variant="body" color="inkMuted">
            {t("person.noReviews")}
          </Text>
        </Card>
      ) : null}
      {/* The bars need every rating; with only the newest ones they would be wrong. */}
      {items.length > 0 && items.length === count ? <Spread items={items} /> : null}
      {items.map((r, i) => (
        <ReviewCard key={`${r.created_at}-${i}`} review={r} />
      ))}
      {count > items.length && items.length > 0 ? (
        <Text variant="caption" color="inkMuted" style={styles.center}>
          {t("person.newest", { n: REVIEWS_LIMIT })}
        </Text>
      ) : null}
    </>
  );
}

/** How many people gave 5, 4, 3, 2 and 1 stars. */
function Spread({ items }: { items: Review[] }) {
  const { t } = useT();
  return (
    <Card>
      {[5, 4, 3, 2, 1].map((stars) => {
        const n = items.filter((r) => r.stars === stars).length;
        const name = stars === 1 ? t("rate.oneStar") : t("rate.nStars", { n: stars });
        return (
          <View key={stars} accessible accessibilityLabel={`${name}: ${n}`} style={styles.barRow}>
            <Text variant="caption" color="inkMuted" style={styles.barEnd}>
              {stars}
            </Text>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${(n / items.length) * 100}%` }]} />
            </View>
            <Text variant="caption" color="inkMuted" style={styles.barEnd}>
              {n}
            </Text>
          </View>
        );
      })}
    </Card>
  );
}

function ReviewCard({ review: r }: { review: Review }) {
  const { t } = useT();
  const name = r.rater_name ?? t("chats.someone");
  const stars = r.stars === 1 ? t("rate.oneStar") : t("rate.nStars", { n: r.stars });
  return (
    <Card>
      <View style={styles.reviewHead}>
        <Avatar name={name} url={null} size={32} />
        <Text variant="bodyStrong" style={styles.reviewer}>
          {name}
        </Text>
        <Text variant="body" color="amberInk" accessibilityLabel={stars}>
          {"★".repeat(r.stars) + "☆".repeat(5 - r.stars)}
        </Text>
      </View>
      {r.comment ? <Text variant="body">{r.comment}</Text> : null}
      <Text variant="caption" color="inkMuted">
        {formatDay(istDateKey(0, new Date(r.created_at)))}
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 14 },
  headText: { flex: 1, gap: spacing.xs },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs + 2 },
  stats: { flexDirection: "row", gap: spacing.sm },
  center: { textAlign: "center" },
  barRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  barEnd: { minWidth: 20, textAlign: "center" },
  track: { flex: 1, height: 6, borderRadius: radii.pill, backgroundColor: colors.track, overflow: "hidden" },
  fill: { height: 6, borderRadius: radii.pill, backgroundColor: colors.amber },
  reviewHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  reviewer: { flex: 1, fontFamily: fonts.sansBold },
});
