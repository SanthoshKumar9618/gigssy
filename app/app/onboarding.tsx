import React, { useState } from "react";
import { Redirect, useRouter, type Href } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { useSaveProfile } from "../src/api/profile";
import { useMe, useMeta } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { useSession } from "../src/auth/SessionContext";
import { AddressFields } from "../src/components/AddressFields";
import { CityPicker } from "../src/components/CityPicker";
import { PageIntro } from "../src/components/PageIntro";
import { SkillPicker } from "../src/components/ProfilePickers";
import { ProfilePhotoEditor } from "../src/components/ProfilePhotoEditor";
import { type Address, editableName, EMPTY_ADDRESS, nameProblem, pincodeProblem, rolesFor, intentFrom, startModeFor, tidyName, type Intent } from "../src/lib/profile";
import { useRoleMode } from "../src/state/RoleContext";
import { categoryColors, colors, radii, shadows, spacing } from "../src/theme/tokens";
import { ArrowRight, Briefcase, Check, RefreshCw, Users } from "../src/ui/icons";
import { BottomBar, Button, Chip, ErrorState, LoadingState, Screen, Text, TextField } from "../src/ui";
import { LANGUAGES, type StringKey, useT } from "../src/i18n";

/** U4: each choice is a card with what it means, not a bare chip. */
const INTENTS: {
  code: Intent;
  label: StringKey;
  sub: StringKey;
  Icon: typeof Briefcase;
  bg: string;
  fg: string;
}[] = [
  {
    code: "freelancer",
    label: "onb.findWork",
    sub: "onb.findWorkSub",
    Icon: Briefcase,
    bg: colors.amberSoft,
    fg: colors.amberInk,
  },
  {
    code: "client",
    label: "onb.needHelp",
    sub: "onb.needHelpSub",
    Icon: Users,
    bg: categoryColors.event_staff.bg,
    fg: categoryColors.event_staff.fg,
  },
  { code: "both", label: "onb.both", sub: "onb.bothSub", Icon: RefreshCw, bg: colors.tealSoft, fg: colors.tealInk },
];

/**
 * F1 first-run step: photo (required), name, home city, and which side of Gigssy the person
 * wants. The tabs send every account here until `/v1/me` says `profile_complete` (a real name,
 * a city and a photo). Then why we check IDs and the ID check, unless one was already sent.
 */
export default function OnboardingScreen() {
  const router = useRouter();
  const { t, lang, setLang } = useT();
  const { status, signOut } = useSession();
  const { setMode } = useRoleMode();
  const me = useMe();
  const meta = useMeta();
  const save = useSaveProfile();

  const [name, setName] = useState<string | null>(null);
  const [city, setCity] = useState<string | null>(null);
  const [intentPick, setIntent] = useState<Intent | null>(null);
  const [skillsPick, setSkills] = useState<string[] | null>(null);
  const [address, setAddress] = useState<Address | null>(null);
  const [photoMissing, setPhotoMissing] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (status === "signedOut") return <Redirect href="/(auth)/login" />;
  if (me.isPending || meta.isPending) return <LoadingState label={t("onb.loading")} />;
  if (failedToLoad(me) || failedToLoad(meta)) {
    const err = me.error ?? meta.error;
    return (
      <ErrorState
        message={friendlyMessage(err)}
        onRetry={() => {
          if (me.isError) void me.refetch();
          if (meta.isError) void meta.refetch();
        }}
      />
    );
  }

  // Fields start from the account (the prefill is computed once, then the person edits it).
  const nameValue = name ?? editableName(me.data.display_name);
  const cityValue = city ?? me.data.home_city_code ?? null;
  // Been here before (the city is only saved here), and back for a photo: start from what they
  // have, or saving would replace their role and skills with this page's defaults.
  const back = me.data.home_city_code != null;
  const intent = intentPick ?? (back ? intentFrom(me.data.roles) : "freelancer");
  const skills = skillsPick ?? (back ? (me.data.skills ?? []) : []);
  const findsWork = intent !== "client";
  const photoUrl = me.data.avatar_url;
  const photoProblem = photoMissing && !photoUrl ? t("onb.photoMissing") : null;
  const needsKyc = me.data.kyc_status === "none";

  const submit = () => {
    setError(null);
    const problem = nameProblem(nameValue);
    setNameError(problem);
    setPhotoMissing(!photoUrl);
    if (problem) {
      setError(problem); // the field may be scrolled away: say it next to the button too
      return;
    }
    if (!photoUrl) return;
    if (!cityValue) {
      setError(t("onb.cityMissing"));
      return;
    }
    const pinProblem = address && pincodeProblem(address.pincode);
    if (pinProblem) {
      setError(pinProblem);
      return;
    }
    save.mutate(
      {
        displayName: tidyName(nameValue),
        cityCode: cityValue,
        roles: rolesFor(intent),
        skills: findsWork ? skills : undefined,
        address: address ?? undefined, // only when typed
      },
      {
        onSuccess: () => {
          if (!back || intentPick) setMode(startModeFor(intent)); // else stay on their side
          if (needsKyc) router.replace("/why-id?first=1" as Href);
          else router.replace("/allow-notifications" as Href);
        },
        onError: (err) => setError(friendlyMessage(err)),
      },
    );
  };

  return (
    <View style={styles.fill}>
      <Screen scroll edges={["top"]}>
        {/* 1 the account, 2 this page, 3 the ID check. */}
        <View style={styles.steps} importantForAccessibility="no-hide-descendants">
          {[1, 2, 3].map((n) => (
            <View key={n} style={[styles.step, n <= 2 && styles.stepDone]} />
          ))}
        </View>
        <Text variant="caption" color="inkMuted">
          {t("auth.step", { n: 2, total: 3 })}
        </Text>
        <PageIntro title={t(back ? "onb.photoTitle" : "onb.title")} body={t(back ? "onb.photoIntro" : "onb.intro")} />

        <ProfilePhotoEditor
          name={nameValue || me.data.display_name}
          url={photoUrl}
          problem={photoProblem}
        />

        <TextField
          label={t("auth.yourName")}
          value={nameValue}
          onChangeText={(v) => {
            setName(v);
            setNameError(null);
          }}
          error={nameError}
          autoCapitalize="words"
          autoComplete="name"
          maxLength={80}
        />

        <CityPicker cities={meta.data.cities} value={cityValue} onChange={setCity} autoLocate />
        <AddressFields value={address ?? { ...EMPTY_ADDRESS, ...me.data.address }} onChange={setAddress} />

        <View style={styles.group}>
          <Text variant="label" color="inkMuted">
            {t("onb.question")}
          </Text>
          <View style={styles.intents} accessibilityRole="radiogroup">
            {INTENTS.map(({ code, label, sub, Icon, bg, fg }) => {
              const on = intent === code;
              return (
                <Pressable
                  key={code}
                  accessibilityRole="radio"
                  accessibilityLabel={t(label)}
                  accessibilityHint={t(sub)}
                  accessibilityState={{ checked: on }}
                  onPress={() => setIntent(code)}
                  style={[styles.intent, on ? styles.intentOn : null]}
                >
                  <View style={[styles.intentIcon, { backgroundColor: bg }]}>
                    <Icon color={fg} size={22} />
                  </View>
                  <View style={styles.flex}>
                    <Text variant="bodyStrong">{t(label)}</Text>
                    <Text variant="caption" color="inkMuted">
                      {t(sub)}
                    </Text>
                  </View>
                  {on ? (
                    <View style={styles.tick}>
                      <Check color={colors.onPrimary} size={14} />
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.group}>
          <Text variant="label" color="inkMuted">
            {t("onb.language")}
          </Text>
          <View style={styles.chips}>
            {LANGUAGES.map((l) => (
              <Chip key={l.code} label={l.native} selected={lang === l.code} onPress={() => setLang(l.code)} />
            ))}
          </View>
        </View>

        {findsWork ? <SkillPicker categories={meta.data.categories} value={skills} onChange={setSkills} /> : null}

        {/* The photo message again here: the photo box may be scrolled out of sight. */}
        {(error ?? photoProblem) ? (
          <Text variant="caption" color="coralInk" accessibilityRole="alert">
            {error ?? photoProblem}
          </Text>
        ) : null}
        <Button title={t("profile.signOut")} variant="ghost" block onPress={() => void signOut()} />
      </Screen>
      {/* U4: Continue stays in reach however long the skills list gets. */}
      <BottomBar>
        <Button
          title={t("onb.continue")}
          variant="accent"
          block
          loading={save.isPending}
          iconAfter={<ArrowRight color={colors.onPrimary} size={18} />}
          onPress={submit}
        />
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  steps: { flexDirection: "row", gap: spacing.xs + 2 },
  step: { flex: 1, height: 5, borderRadius: radii.pill, backgroundColor: colors.track },
  stepDone: { backgroundColor: colors.amber },
  tick: {
    width: 24,
    height: 24,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.amber,
  },
  intents: { gap: spacing.sm },
  intent: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radii.card,
    borderWidth: 2,
    borderColor: "transparent",
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  intentOn: { borderColor: colors.amber },
  intentIcon: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  group: { gap: spacing.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
