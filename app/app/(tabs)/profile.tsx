import React from "react";
import { useRouter, type Href } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { useMe, useMeta } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { useSession } from "../../src/auth/SessionContext";
import { useRoleMode } from "../../src/state/RoleContext";
import { colors, radii, shadows, spacing, touch } from "../../src/theme/tokens";
import { Avatar, Badge, Button, Card, Chip, ErrorState, LoadingState, Screen, Text } from "../../src/ui";
import {
  BadgeCheck,
  Bell,
  ChevronRight,
  EyeOff,
  Inbox,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  SquarePen,
} from "../../src/ui/icons";
import { LANGUAGES, type StringKey, useT } from "../../src/i18n";

type LinkKey = "kyc" | "police" | "edit" | "inbox" | "settings" | "privacy" | "invite" | "blocked";
/** U5: verification first (what unlocks gigs), then your profile, alerts, privacy. */
const LINKS: { key: LinkKey; label: StringKey; href: Href; Icon: typeof Bell }[] = [
  { key: "kyc", label: "profile.kyc", href: "/(auth)/kyc", Icon: BadgeCheck },
  { key: "police", label: "profile.police", href: "/police-check", Icon: ShieldCheck },
  { key: "edit", label: "profile.editProfile", href: "/edit-profile", Icon: SquarePen },
  { key: "inbox", label: "profile.inbox", href: "/inbox", Icon: Inbox },
  { key: "settings", label: "profile.notificationSettings", href: "/notification-settings", Icon: SlidersHorizontal },
  { key: "privacy", label: "profile.privacy", href: "/privacy", Icon: EyeOff },
  { key: "invite", label: "profile.invite", href: "/invite", Icon: Plus },
  { key: "blocked", label: "profile.blocked", href: "/blocked", Icon: Bell },
];

/** Server badge value -> words (identity KycBadgeStatus). Unknown -> "not verified yet". */
const KYC_LABEL: Record<string, StringKey> = {
  none: "profile.kycNone",
  in_review: "profile.kycInReview",
  verified: "profile.kycVerified",
  rejected: "profile.kycRejected",
};

/** F5.4: each choice is written in its own script, so anyone can find theirs. */
function LanguageCard() {
  const { lang, setLang, t } = useT();
  return (
    <Card>
      <Text variant="label" color="inkMuted">
        {t("language.title")}
      </Text>
      <View style={styles.badges} accessibilityRole="radiogroup">
        {LANGUAGES.map((l) => (
          <Chip
            key={l.code}
            label={l.native}
            selected={lang === l.code}
            accessibilityLabel={l.code === "en" ? l.english : `${l.native}, ${l.english}`}
            onPress={() => setLang(l.code)}
          />
        ))}
      </View>
      <Text variant="caption" color="inkMuted">
        {t("language.hint")}
      </Text>
    </Card>
  );
}

function MeCard() {
  const { t } = useT();
  const me = useMe();
  const meta = useMeta();
  const categoryName = (code: string) =>
    meta.data?.categories.find((c) => c.code === code)?.name ?? code;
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
    <Card>
      <View style={styles.header}>
        <Avatar name={u.display_name} url={u.avatar_url} size={64} />
        <View style={styles.headerText}>
          <Text variant="title">{u.display_name}</Text>
          <Text variant="caption" color="inkMuted">
            {t("profile.mobileEnding", { last4: u.phone_last4 })}
            {u.home_city_code ? ` · ${u.home_city_code}` : ""}
          </Text>
          <View style={styles.badges}>
            <Badge
              label={t(KYC_LABEL[u.kyc_status] ?? "profile.kycNone")}
              tone={u.kyc_status === "verified" ? "teal" : "amber"}
            />
          </View>
        </View>
      </View>
      {/* U5: the three numbers people look for. No no-show count: the API doesn't expose one. */}
      <View style={styles.stats}>
        <Stat value={String(u.jobs_done)} label={t("profile.statGigs")} />
        <Stat value={u.rating_avg != null ? u.rating_avg.toFixed(1) : "–"} label={t("profile.statRating")} />
        <Stat value={String(u.rating_count)} label={t("profile.statRatings")} />
      </View>
      {u.bio ? <Text variant="body">{u.bio}</Text> : null}
      {u.roles.includes("freelancer") ? (
        <Text variant="caption" color="inkMuted">
          {u.skills && u.skills.length > 0
            ? t("profile.skills", { list: u.skills.map((s) => categoryName(s)).join(", ") })
            : t("profile.noSkills")}
        </Text>
      ) : null}
    </Card>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.stat}>
      <Text variant="money" style={styles.statValue}>
        {value}
      </Text>
      <Text variant="caption" color="inkMuted">
        {label}
      </Text>
    </View>
  );
}

export default function ProfileScreen() {
  const router = useRouter();
  const { status, signOut } = useSession();
  const { mode, toggleMode } = useRoleMode();
  const { t } = useT();
  const me = useMe();
  const meta = useMeta();
  const sub: Partial<Record<LinkKey, string>> = me.data
    ? {
        kyc: t(KYC_LABEL[me.data.kyc_status] ?? "profile.kycNone"),
        edit: me.data.skills?.length
          ? me.data.skills.map((c) => meta.data?.categories.find((x) => x.code === c)?.name ?? c).join(", ")
          : undefined,
      }
    : {};

  if (status !== "signedIn") {
    return (
      <Screen edges={[]}>
        <Card>
          <Text variant="heading">{t("profile.notSignedIn")}</Text>
          <Text variant="caption" color="inkMuted">
            {t("profile.notSignedInBody")}
          </Text>
          <LanguageCard />
          <Button title={t("profile.signIn")} block onPress={() => router.push("/(auth)/login")} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen scroll edges={[]}>
      <MeCard />

      <Card>
        <Text variant="label" color="inkMuted">
          {t("profile.activeMode")}
        </Text>
        <Text variant="title" color="tealInk">
          {mode === "freelancer" ? t("profile.findWork") : t("profile.needHelp")}
        </Text>
        <Button
          title={t("profile.switchTo", { mode: mode === "freelancer" ? t("profile.needHelp") : t("profile.findWork") })}
          variant="secondary"
          block
          onPress={toggleMode}
        />
      </Card>

      <LanguageCard />

      {LINKS.map(({ key, label, href, Icon }) => (
        <Pressable
          key={key}
          accessibilityRole="link"
          accessibilityHint={sub[key]}
          onPress={() => router.push(href)}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <View style={styles.rowIcon}>
            <Icon color={colors.tealInk} size={18} />
          </View>
          <View style={styles.rowText}>
            <Text variant="bodyStrong">{t(label)}</Text>
            {sub[key] ? (
              <Text variant="caption" color="inkMuted" numberOfLines={1}>
                {sub[key]}
              </Text>
            ) : null}
          </View>
          <ChevronRight color={colors.inkMuted} size={20} />
        </Pressable>
      ))}

      <Button title={t("profile.signOut")} variant="danger" block onPress={() => void signOut()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  headerText: { flex: 1, gap: spacing.xxs },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  stats: { flexDirection: "row", gap: spacing.sm },
  stat: { flex: 1, alignItems: "center", paddingVertical: spacing.sm, borderRadius: radii.button, backgroundColor: colors.surfaceMuted },
  statValue: { fontSize: 20, lineHeight: 26 },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.tealSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  rowText: { flex: 1, gap: 2 },
  row: {
    minHeight: touch.minHeight + 12,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.button,
    ...shadows.card, // Visual system v2: white card rows, no border
  },
  pressed: { backgroundColor: colors.surfaceMuted },
});
