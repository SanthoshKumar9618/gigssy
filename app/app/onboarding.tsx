import React, { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { friendlyMessage } from "../src/api/client";
import { useSaveProfile } from "../src/api/profile";
import { useMe, useMeta } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { useSession } from "../src/auth/SessionContext";
import { CityPicker, SkillPicker } from "../src/components/ProfilePickers";
import { editableName, nameProblem, rolesFor, startModeFor, tidyName, type Intent } from "../src/lib/profile";
import { useRoleMode } from "../src/state/RoleContext";
import { colors, radii, shadows, spacing } from "../src/theme/tokens";
import { Briefcase, ClipboardList, LayoutGrid } from "../src/ui/icons";
import { Button, Chip, ErrorState, LoadingState, Screen, Text, TextField } from "../src/ui";
import { LANGUAGES, type StringKey, useT } from "../src/i18n";

/** U4: each choice is a card with what it means, not a bare chip. */
const INTENTS: {
  code: Intent;
  label: StringKey;
  sub: StringKey;
  Icon: typeof Briefcase;
}[] = [
  {
    code: "freelancer",
    label: "onb.findWork",
    sub: "onb.findWorkSub",
    Icon: Briefcase,
  },
  {
    code: "client",
    label: "onb.needHelp",
    sub: "onb.needHelpSub",
    Icon: ClipboardList,
  },
  { code: "both", label: "onb.both", sub: "onb.bothSub", Icon: LayoutGrid },
];

/**
 * F1 first-run step: name, home city, and which side of Gigssy the person wants. The tabs
 * send every account here until `/v1/me` says `profile_complete` (a real name + a city).
 */
export default function OnboardingScreen() {
  const router = useRouter();
  const { t, lang, setLang } = useT();
  const insets = useSafeAreaInsets();
  const { status, signOut } = useSession();
  const { setMode } = useRoleMode();
  const me = useMe();
  const meta = useMeta();
  const save = useSaveProfile();

  const [name, setName] = useState<string | null>(null);
  const [city, setCity] = useState<string | null>(null);
  const [intent, setIntent] = useState<Intent>("freelancer");
  const [skills, setSkills] = useState<string[]>([]);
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
  const findsWork = intent !== "client";

  const submit = () => {
    setError(null);
    const problem = nameProblem(nameValue);
    setNameError(problem);
    if (problem) return;
    if (!cityValue) {
      setError(t("onb.cityMissing"));
      return;
    }
    save.mutate(
      {
        displayName: tidyName(nameValue),
        cityCode: cityValue,
        roles: rolesFor(intent),
        skills: findsWork ? skills : undefined,
      },
      {
        onSuccess: () => {
          setMode(startModeFor(intent));
          router.replace("/(tabs)/feed");
        },
        onError: (err) => setError(friendlyMessage(err)),
      },
    );
  };

  return (
    <View style={styles.fill}>
      <Screen scroll edges={["top"]}>
        <Text variant="display">{t("onb.title")}</Text>
        <Text variant="body" color="inkMuted">
          {t("onb.intro")}
        </Text>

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

        <CityPicker cities={meta.data.cities} value={cityValue} onChange={setCity} />

        <View style={styles.group}>
          <Text variant="label" color="inkMuted">
            {t("onb.question")}
          </Text>
          <View style={styles.intents} accessibilityRole="radiogroup">
            {INTENTS.map(({ code, label, sub, Icon }) => {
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
                  <View style={[styles.intentIcon, on ? styles.intentIconOn : null]}>
                    <Icon color={on ? colors.navy : colors.inkMuted} size={20} />
                  </View>
                  <View style={styles.flex}>
                    <Text variant="bodyStrong">{t(label)}</Text>
                    <Text variant="caption" color="inkMuted">
                      {t(sub)}
                    </Text>
                  </View>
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

        {error ? (
          <Text variant="caption" color="coralInk" accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
        <Button title={t("profile.signOut")} variant="ghost" block onPress={() => void signOut()} />
      </Screen>
      {/* U4: Continue stays in reach however long the skills list gets. */}
      <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, spacing.sm) + spacing.sm }]}>
        <Button title={t("onb.continue")} variant="accent" block loading={save.isPending} onPress={submit} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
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
  intentOn: { borderColor: colors.amber, backgroundColor: colors.amberSoft },
  intentIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  intentIconOn: { backgroundColor: colors.amber },
  bar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm + 2,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.card,
    borderTopRightRadius: radii.card,
    ...shadows.card,
  },
  group: { gap: spacing.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
