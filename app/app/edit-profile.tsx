import React, { useState } from "react";
import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { useRemoveAvatar, useSaveProfile, useSetAvatar } from "../src/api/profile";
import { useMe, useMeta } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { CityPicker, SkillPicker } from "../src/components/ProfilePickers";
import { BIO_MAX, editableName, nameProblem, tidyName } from "../src/lib/profile";
import { pickPhoto, UploadFailed } from "../src/media/upload";
import { colors, radii, shadows, spacing } from "../src/theme/tokens";
import { Avatar, Button, ErrorState, LoadingState, Screen, Text, TextField } from "../src/ui";
import { translate as tr, useT } from "../src/i18n";

function photoMessage(err: unknown): string {
  if (err instanceof UploadFailed) {
    if (err.status === 413) return tr("edit.tooLarge");
    return tr("edit.uploadFailed");
  }
  return friendlyMessage(err);
}

/** Profile photo: take or choose one (cropped square), or remove it. Saved immediately. */
function PhotoEditor({ name, url }: { name: string; url: string | null | undefined }) {
  const { t } = useT();
  const setAvatar = useSetAvatar();
  const removeAvatar = useRemoveAvatar();
  const [error, setError] = useState<string | null>(null);
  const busy = setAvatar.isPending || removeAvatar.isPending;

  const choose = async (source: "camera" | "library") => {
    setError(null);
    const uri = await pickPhoto(source, source === "camera", true);
    if (!uri) return;
    setAvatar.mutate(uri, { onError: (err) => setError(photoMessage(err)) });
  };
  const remove = () => {
    setError(null);
    removeAvatar.mutate(undefined, {
      onError: (err) => setError(friendlyMessage(err)),
    });
  };

  return (
    <View style={styles.photo}>
      <View style={styles.photoRow}>
        <Avatar name={name} url={url} size={88} />
        <View style={styles.photoText}>
          <Text variant="heading">{t("edit.photo")}</Text>
          <Text variant="caption" color="inkMuted">
            {busy ? t("edit.savingPhoto") : t("edit.photoHint")}
          </Text>
        </View>
      </View>
      <View style={styles.photoButtons}>
        <Button title={t("edit.takePhoto")} variant="secondary" disabled={busy} onPress={() => void choose("camera")} />
        <Button title={t("edit.choosePhoto")} variant="secondary" disabled={busy} onPress={() => void choose("library")} />
        {url ? <Button title={t("pano.remove")} variant="ghost" disabled={busy} onPress={remove} /> : null}
      </View>
      {error ? (
        <Text variant="caption" color="coralInk" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/** Edit photo, name, home city, bio and skills. The photo saves at once; the rest on "Save". */
export default function EditProfileScreen() {
  const router = useRouter();
  const { t } = useT();
  const me = useMe();
  const meta = useMeta();
  const save = useSaveProfile();

  const [name, setName] = useState<string | null>(null);
  const [city, setCity] = useState<string | null>(null);
  const [bio, setBio] = useState<string | null>(null);
  const [skills, setSkills] = useState<string[] | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (me.isPending || meta.isPending) return <LoadingState label={t("edit.loading")} />;
  if (failedToLoad(me) || failedToLoad(meta)) {
    return (
      <ErrorState
        message={friendlyMessage(me.error ?? meta.error)}
        onRetry={() => {
          if (me.isError) void me.refetch();
          if (meta.isError) void meta.refetch();
        }}
      />
    );
  }

  const u = me.data;
  const nameValue = name ?? editableName(u.display_name);
  const cityValue = city ?? u.home_city_code ?? null;
  const bioValue = bio ?? u.bio ?? "";
  const skillsValue = skills ?? u.skills ?? [];
  const findsWork = u.roles.includes("freelancer");

  const submit = () => {
    setError(null);
    const problem = nameProblem(nameValue);
    setNameError(problem);
    if (problem) return;
    if (!cityValue) {
      setError(t("edit.pickCity"));
      return;
    }
    save.mutate(
      {
        displayName: tidyName(nameValue),
        cityCode: cityValue,
        bio: bioValue,
        skills: skills ?? undefined, // only when changed
      },
      {
        onSuccess: () => router.back(),
        onError: (err) => setError(friendlyMessage(err)),
      },
    );
  };

  return (
    <Screen scroll>
      <PhotoEditor name={u.display_name} url={u.avatar_url} />
      <TextField
        label={t("edit.name")}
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
      <TextField
        label={t("edit.about")}
        hint={t("edit.aboutHint", { n: bioValue.length, max: BIO_MAX })}
        value={bioValue}
        onChangeText={setBio}
        multiline
        maxLength={BIO_MAX}
      />
      {findsWork ? <SkillPicker categories={meta.data.categories} value={skillsValue} onChange={setSkills} /> : null}
      {error ? (
        <Text variant="caption" color="coralInk" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <Button title={t("edit.save")} variant="accent" block loading={save.isPending} onPress={submit} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  photo: {
    gap: spacing.sm,
    padding: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    ...shadows.card, // Visual system v2: same as Card
  },
  photoRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  photoText: { flex: 1, gap: spacing.xxs },
  photoButtons: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
