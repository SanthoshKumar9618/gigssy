import React from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import { colors, radii, spacing } from "../theme/tokens";
import { Text, TextLink } from "../ui";
import { Camera, CircleCheck } from "../ui/icons";
import { useT } from "../i18n";

/**
 * U6 (11 Dec 2026): one photo slot for ID and police checks. Empty: a dashed box you tap to
 * open the camera, with "choose from gallery" under it. Filled: the preview, "Added" and
 * "Retake". The caller does the picking, so permissions and errors stay where they were.
 */
export function PhotoTile({
  label,
  hint,
  uri,
  onCamera,
  onGallery,
  icon,
  aspectRatio = 1.6,
  previewLabel,
}: {
  label: string;
  hint?: string;
  uri: string | null;
  onCamera: () => void;
  /** Leave out for a selfie: it must be taken now. */
  onGallery?: () => void;
  icon?: React.ReactNode;
  aspectRatio?: number;
  /** What a screen reader says for the preview; default "Photo of <label>". */
  previewLabel?: string;
}) {
  const { t } = useT();
  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        {icon ? <View style={styles.icon}>{icon}</View> : null}
        <View style={styles.flex}>
          <Text variant="bodyStrong">{label}</Text>
          {hint ? (
            <Text variant="caption" color="inkMuted">
              {hint}
            </Text>
          ) : null}
        </View>
      </View>
      {uri ? (
        <View style={styles.filled}>
          <Image
            source={{ uri }}
            style={[styles.preview, { aspectRatio }]}
            resizeMode="cover"
            accessibilityLabel={previewLabel ?? t("kyc.photoA11y", { label })}
          />
          <View style={styles.row}>
            <CircleCheck color={colors.tealInk} size={16} />
            <Text variant="caption" color="tealInk" style={styles.flex}>
              {t("photo.added")}
            </Text>
            <TextLink title={t("kyc.retake")} onPress={onCamera} />
          </View>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t("kyc.takePhoto")}: ${label}`}
          onPress={onCamera}
          style={({ pressed }) => [styles.empty, { aspectRatio: Math.max(aspectRatio, 2.2) }, pressed && styles.pressed]}
        >
          <Camera color={colors.tealInk} size={26} />
          <Text variant="bodyStrong" color="tealInk">
            {t("kyc.takePhoto")}
          </Text>
        </Pressable>
      )}
      {!uri && onGallery ? <TextLink title={t("kyc.gallery")} onPress={onGallery} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  icon: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.tealSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  flex: { flex: 1 },
  empty: {
    width: "100%",
    borderRadius: radii.card - 4,
    borderWidth: 2,
    borderStyle: "dashed",
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
  },
  pressed: { backgroundColor: colors.tealSoft },
  filled: { gap: spacing.sm },
  preview: { width: "100%", borderRadius: radii.card - 4 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.xs + 2 },
});
