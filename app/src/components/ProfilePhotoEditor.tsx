import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { friendlyMessage } from "../api/client";
import { useRemoveAvatar, useSetAvatar } from "../api/profile";
import { translate as tr, useT } from "../i18n";
import { pickPhoto, UploadFailed } from "../media/upload";
import { colors, radii, shadows, spacing } from "../theme/tokens";
import { Avatar, Button, Text } from "../ui";

function photoMessage(err: unknown): string {
  if (err instanceof UploadFailed) {
    if (err.status === 413) return tr("edit.tooLarge");
    return tr("edit.uploadFailed");
  }
  return friendlyMessage(err);
}

/**
 * Profile photo: take or choose one (cropped square), or remove it. Saved immediately.
 * Used by Edit profile and by the first-run profile step, which passes `problem` when the
 * person continues without a photo.
 */
export function ProfilePhotoEditor({
  name,
  url,
  problem,
}: {
  name: string;
  url: string | null | undefined;
  problem?: string | null;
}) {
  const { t } = useT();
  const setAvatar = useSetAvatar();
  const removeAvatar = useRemoveAvatar();
  const [error, setError] = useState<string | null>(null);
  const busy = setAvatar.isPending || removeAvatar.isPending;
  const shown = error ?? problem;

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
        <Button title={t("edit.takePhoto")} variant="secondary" grow disabled={busy} onPress={() => void choose("camera")} />
        <Button title={t("edit.choosePhoto")} variant="secondary" grow disabled={busy} onPress={() => void choose("library")} />
        {url ? <Button title={t("pano.remove")} variant="ghost" grow disabled={busy} onPress={remove} /> : null}
      </View>
      {shown ? (
        <Text variant="caption" color="coralInk" accessibilityRole="alert">
          {shown}
        </Text>
      ) : null}
    </View>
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
