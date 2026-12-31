import React from "react";
import { type Href, useRouter } from "expo-router";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { usePresence } from "../src/api/presence";
import { useFavourites } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { PosterAvatar } from "../src/components/PosterAvatar";
import { PresenceLine } from "../src/components/PresenceLine";
import { RefreshNote } from "../src/components/RefreshNote";
import { useT } from "../src/i18n";
import { inviteHref, workedWithYou } from "../src/lib/invites";
import { personHref } from "../src/lib/safety";
import { usePullRefresh } from "../src/lib/usePullRefresh";
import { colors, fonts, spacing } from "../src/theme/tokens";
import { Badge, BottomBar, Button, Card, EmptyState, ErrorState, SkeletonList, Text } from "../src/ui";
import { Plus, Star } from "../src/ui/icons";

/** People I rated 5 stars, to invite to a new gig before it goes public (redesign 6.8). */
export default function FavouritesScreen() {
  const router = useRouter();
  const { t } = useT();
  const favourites = useFavourites();
  const presence = usePresence(favourites.data?.map((p) => p.user_id));
  const pull = usePullRefresh(favourites.refetch, favourites.isRefetching);

  if (favourites.isPending) return <SkeletonList label={t("common.loading")} />;
  if (failedToLoad(favourites)) {
    return (
      <ErrorState
        message={friendlyMessage(favourites.error)}
        onRetry={() => void favourites.refetch()}
        retrying={favourites.isFetching}
      />
    );
  }
  const people = favourites.data;
  if (people.length === 0) return <EmptyState Icon={Star} title={t("fav.emptyTitle")} message={t("fav.emptyBody")} />;

  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl {...pull} colors={[colors.teal]} />}>
        <RefreshNote query={favourites} />
        <Text variant="caption" color="inkMuted">
          {t("fav.intro")}
        </Text>
        {people.map((p) => (
          <Card key={p.user_id}>
            <View style={styles.row}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("person.open", { name: p.display_name })}
                onPress={() => router.push(personHref(p.user_id) as Href)}
                style={({ pressed }) => [styles.person, pressed && styles.pressed]}
              >
                <PosterAvatar userId={p.user_id} name={p.display_name} size={48} />
                <View style={styles.flex}>
                  <Text variant="bodyStrong" style={styles.strong}>
                    {p.display_name}
                  </Text>
                  <Text variant="caption" color="inkMuted">
                    {p.rating_avg != null ? `★ ${p.rating_avg.toFixed(1)} · ` : ""}
                    {workedWithYou(p.gigs_with_me)}
                  </Text>
                  <PresenceLine presence={presence.get(p.user_id)} />
                  {p.available_today ? <Badge label={t("avail.freeToday")} tone="teal" /> : null}
                </View>
              </Pressable>
              <Button
                title={t("fav.invite")}
                accessibilityLabel={t("fav.inviteName", { name: p.display_name })}
                onPress={() => router.push(inviteHref([p.user_id]) as Href)}
              />
            </View>
          </Card>
        ))}
      </ScrollView>
      {people.length > 1 ? (
        <BottomBar>
          <Button
            title={t("fav.postForAll")}
            block
            iconAfter={<Plus color={colors.onPrimary} size={18} />}
            onPress={() => router.push(inviteHref(people.map((p) => p.user_id)) as Href)}
          />
        </BottomBar>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm + 4 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4 },
  person: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm + 4, minHeight: 48 },
  pressed: { opacity: 0.7 },
  flex: { flex: 1 },
  strong: { fontFamily: fonts.sansBold },
});
