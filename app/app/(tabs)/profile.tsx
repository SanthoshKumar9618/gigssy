import React, { useEffect, useState } from "react";
import { useNavigation, useRouter, type Href } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { useMe, useMeta, useNotificationPrefs, usePlan } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { useSession } from "../../src/auth/SessionContext";
import { LanguageList } from "../../src/components/LanguageList";
import { MenuCard, MenuRow } from "../../src/components/MenuRow";
import { RoundButton } from "../../src/components/RoundButton";
import { StatTile } from "../../src/components/StatTile";
import { LANGUAGES, type StringKey, useT } from "../../src/i18n";
import { alertsSummary } from "../../src/lib/notifications";
import { statusLine } from "../../src/lib/plan";
import { personHref } from "../../src/lib/safety";
import { colors, radii, spacing } from "../../src/theme/tokens";
import { Avatar, Badge, Button, Card, ErrorState, HeroGradient, LoadingState, Screen, Text, TextLink } from "../../src/ui";
import {
  Ban,
  Bell,
  CalendarClock,
  CircleUser,
  Eye,
  Gift,
  Heart,
  Inbox,
  IndianRupee,
  Languages,
  LifeBuoy,
  Lock,
  Star,
  LogOut,
  Medal,
  Shield,
  ShieldCheck,
  UserX,
  Wallet,
} from "../../src/ui/icons";

/** Server badge value -> words (identity KycBadgeStatus). Unknown -> "not verified yet". */
const KYC_LABEL: Record<string, StringKey> = {
  none: "profile.kycNone",
  in_review: "profile.kycInReview",
  verified: "profile.kycVerified",
  rejected: "profile.kycRejected",
};

/** The badge only changes when a reviewer decides, so a request being checked still says "none". */
const POLICE_LABEL: Record<string, StringKey> = {
  cleared: "applicant.policeVerified",
  expired: "track.expired",
};

function MeCard() {
  const { t } = useT();
  const router = useRouter();
  const me = useMe();
  const meta = useMeta();
  const cityName = (code: string) => meta.data?.cities.find((c) => c.code === code)?.name ?? code;
  if (me.isPending) return <LoadingState label={t("profile.loading")} />;
  if (failedToLoad(me)) {
    return (
      <ErrorState
        message={friendlyMessage(me.error)}
        onRetry={() => void me.refetch()}
        retrying={me.isFetching}
      />
    );
  }
  const u = me.data;
  return (
    <HeroGradient straight style={styles.hero}>
      <View style={styles.header}>
        <Avatar name={u.display_name} url={u.avatar_url} size={68} />
        <View style={styles.headerText}>
          <Text variant="title" style={styles.name}>
            {u.display_name}
          </Text>
          <Text variant="caption" color="inkMuted">
            {t("profile.mobileEnding", { last4: u.phone_last4 })}
            {u.home_city_code ? ` · ${cityName(u.home_city_code)}` : ""}
          </Text>
          <View style={styles.badges}>
            <Badge
              label={t(KYC_LABEL[u.kyc_status] ?? "profile.kycNone")}
              tone={u.kyc_status === "verified" ? "teal" : "amber"}
            />
          </View>
        </View>
      </View>
      {u.bio ? <Text variant="body">{u.bio}</Text> : null}
      {/* U5: the three numbers others see too. The rest (no-shows, money) is on the performance page. */}
      <View style={styles.stats}>
        <StatTile value={String(u.jobs_done)} label={t("profile.statGigs")} />
        <StatTile value={u.rating_avg != null ? u.rating_avg.toFixed(1) : "–"} label={t("profile.statRating")} color="amberInk" />
        <StatTile value={String(u.rating_count)} label={t("profile.statRatings")} />
      </View>
      <View style={styles.more}>
        <TextLink title={t("perf.see")} color="amberInk" onPress={() => router.push("/performance" as Href)} />
      </View>
    </HeroGradient>
  );
}

export default function ProfileScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { status, signOut } = useSession();
  const [leaving, setLeaving] = useState(false); // slow on a bad network: show that it was tapped
  const { t, lang } = useT();
  const me = useMe().data;
  const meta = useMeta().data;
  const prefs = useNotificationPrefs().data;
  const plan = usePlan().data;

  useEffect(() => {
    navigation.setOptions({
      headerRight: () => <RoundButton kind="settings" onPress={() => router.push("/settings" as Href)} />,
    });
  }, [navigation, router]);

  function leave() {
    setLeaving(true);
    void signOut().finally(() => setLeaving(false));
  }

  if (status !== "signedIn") {
    return (
      <Screen scroll edges={[]}>
        <Card>
          <Text variant="heading">{t("profile.notSignedIn")}</Text>
          <Text variant="caption" color="inkMuted">
            {t("profile.notSignedInBody")}
          </Text>
          <Button title={t("profile.signIn")} block onPress={() => router.push("/(auth)/login")} />
        </Card>
        <LanguageList />
      </Screen>
    );
  }

  const skills = me?.skills?.length
    ? me.skills.map((c) => meta?.categories.find((x) => x.code === c)?.name ?? c).join(", ")
    : me?.roles.includes("freelancer")
      ? t("profile.noSkills")
      : undefined;
  const go = (href: Href) => () => router.push(href);

  return (
    <Screen scroll edges={[]}>
      <MeCard />

      {me?.status === "suspended" ? (
        <MenuCard>
          <MenuRow Icon={Ban} tint="coral" title={t("gate.suspendedTitle")} sub={t("suspended.see")} onPress={go("/suspended" as Href)} />
        </MenuCard>
      ) : null}

      <MenuCard>
        <MenuRow
          Icon={ShieldCheck}
          tint="teal"
          title={t("profile.kyc")}
          sub={me ? t(KYC_LABEL[me.kyc_status] ?? "profile.kycNone") : undefined}
          onPress={go("/(auth)/kyc")}
        />
        <MenuRow
          Icon={Shield}
          tint="amber"
          title={t("profile.police")}
          sub={me ? t(POLICE_LABEL[me.police_status] ?? "profile.policeWhy") : undefined}
          onPress={go("/police-check")}
        />
        <MenuRow
          Icon={Wallet}
          tint="teal"
          title={t("profile.plan")}
          sub={plan ? statusLine(plan) : undefined}
          onPress={go("/plan")}
        />
        {me ? (
          <MenuRow Icon={Eye} tint="teal" title={t("person.seeMine")} onPress={go(personHref(me.user_id) as Href)} />
        ) : null}
        <MenuRow Icon={CircleUser} tint="violet" title={t("profile.editProfile")} sub={skills} onPress={go("/edit-profile")} />
        {me?.roles.includes("freelancer") ? (
          <MenuRow
            Icon={CalendarClock}
            tint="teal"
            title={t("avail.title")}
            sub={t("avail.menuSub")}
            onPress={go("/availability" as Href)}
          />
        ) : null}
        <MenuRow
          Icon={Bell}
          tint="blue"
          title={t("profile.notificationSettings")}
          sub={prefs ? alertsSummary(prefs) : undefined}
          onPress={go("/notification-settings")}
        />
        <MenuRow Icon={Lock} tint="grey" title={t("profile.privacy")} onPress={go("/privacy")} />
      </MenuCard>

      <MenuCard>
        <MenuRow Icon={IndianRupee} tint="teal" title={t("money.title")} sub={t("money.sub")} onPress={go("/money" as Href)} />
        {me?.roles.includes("freelancer") ? (
          <MenuRow Icon={Medal} tint="amber" title={t("goal.title")} sub={t("goal.menuSub")} onPress={go("/goals" as Href)} />
        ) : null}
        <MenuRow Icon={Heart} tint="coral" title={t("saved.title")} onPress={go("/saved" as Href)} />
        <MenuRow Icon={Star} tint="amber" title={t("fav.title")} sub={t("fav.sub")} onPress={go("/favourites" as Href)} />
        <MenuRow Icon={Inbox} tint="blue" title={t("profile.inbox")} onPress={go("/inbox")} />
        <MenuRow Icon={LifeBuoy} tint="coral" title={t("profile.help")} onPress={go("/help" as Href)} />
        <MenuRow Icon={Gift} tint="amber" title={t("profile.invite")} onPress={go("/invite")} />
        <MenuRow
          Icon={Languages}
          tint="violet"
          title={t("language.title")}
          sub={LANGUAGES.find((l) => l.code === lang)?.native}
          onPress={go("/settings" as Href)}
        />
        <MenuRow Icon={UserX} tint="grey" title={t("profile.blocked")} onPress={go("/blocked")} />
      </MenuCard>

      {/* Developer builds only: see app/map-check.tsx. */}
      {__DEV__ ? (
        <Button title="Map check (dev)" variant="ghost" block onPress={() => router.push("/map-check" as Href)} />
      ) : null}

      <Button
        title={t("profile.signOut")}
        variant="danger"
        block
        icon={<LogOut color={colors.coralInk} size={18} />}
        loading={leaving}
        onPress={leave}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { gap: 14, padding: spacing.md, borderRadius: radii.xl },
  header: { flexDirection: "row", alignItems: "center", gap: 14 },
  headerText: { flex: 1, gap: spacing.xs },
  name: { fontSize: 24, lineHeight: 30 },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  stats: { flexDirection: "row", gap: spacing.sm },
  more: { alignItems: "center", marginVertical: -spacing.sm },
});
