import React, { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { useSaveProfile } from "../src/api/profile";
import { useMe, useMeta } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { useSession } from "../src/auth/SessionContext";
import { CityPicker, SkillPicker } from "../src/components/ProfilePickers";
import { editableName, nameProblem, rolesFor, startModeFor, tidyName, type Intent } from "../src/lib/profile";
import { useRoleMode } from "../src/state/RoleContext";
import { spacing } from "../src/theme/tokens";
import { Button, Chip, ErrorState, LoadingState, Screen, Text, TextField } from "../src/ui";
import { type StringKey, useT } from "../src/i18n";

const INTENTS: { code: Intent; label: StringKey }[] = [
  { code: "freelancer", label: "onb.findWork" },
  { code: "client", label: "onb.needHelp" },
  { code: "both", label: "onb.both" },
];

/**
 * F1 first-run step: name, home city, and which side of Gigssy the person wants. The tabs
 * send every account here until `/v1/me` says `profile_complete` (a real name + a city).
 */
export default function OnboardingScreen() {
  const router = useRouter();
  const { t } = useT();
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
      }
    );
  };

  return (
    <Screen scroll edges={["top", "bottom"]}>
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
        <View style={styles.chips}>
          {INTENTS.map((i) => (
            <Chip key={i.code} label={t(i.label)} selected={intent === i.code} onPress={() => setIntent(i.code)} />
          ))}
        </View>
      </View>

      {findsWork ? <SkillPicker categories={meta.data.categories} value={skills} onChange={setSkills} /> : null}

      {error ? (
        <Text variant="caption" color="coralInk" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <Button title={t("onb.continue")} variant="accent" block loading={save.isPending} onPress={submit} />
      <Button title={t("profile.signOut")} variant="ghost" block onPress={() => void signOut()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
