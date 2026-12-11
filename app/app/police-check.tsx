import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { StyleSheet, View } from "react-native";
import { PhotoTile } from "../src/components/PhotoTile";
import { friendlyMessage, isApiError } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, usePoliceCheck } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { istToday, policeView } from "../src/lib/policeCheck";
import { pickPhoto, uploadPhoto } from "../src/media/upload";
import { colors, radii, spacing } from "../src/theme/tokens";
import { EyeOff, FileText, ShieldCheck, Sun } from "../src/ui/icons";
import { Badge, Button, Card, ErrorState, LoadingState, Screen, Text } from "../src/ui";
import { type StringKey, useT } from "../src/i18n";

/** U6: the photo advice as three scannable tips instead of one sentence. */
const TIPS: { key: StringKey; Icon: typeof Sun }[] = [
  { key: "police.tipFlat", Icon: Sun },
  { key: "police.tipReadable", Icon: FileText },
  { key: "police.tipPrivate", Icon: EyeOff },
];

/**
 * Profile → Police verification (F4.3). Status, expiry, and the certificate upload.
 * The photo goes straight to storage (signed link); the server strips EXIF and only staff can
 * open it, through an audited view.
 */
export default function PoliceCheckScreen() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const check = usePoliceCheck();
  const [photo, setPhoto] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const submit = useMutation({
    mutationFn: async (uri: string) => {
      const mediaId = await uploadPhoto(uri, "police_certificate", 2000); // text must stay readable
      return api.post("/v1/police-checks", { body: { certificate_media_id: mediaId } });
    },
    onSuccess: () => {
      setPhoto(null);
      setMessage(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.policeCheck });
      void queryClient.invalidateQueries({ queryKey: queryKeys.me }); // police badge
    },
    onError: (err) => {
      if (isApiError(err, "CONFLICT")) {
        setMessage(t("police.alreadyOpen"));
        void queryClient.invalidateQueries({ queryKey: queryKeys.policeCheck });
      } else {
        setMessage(friendlyMessage(err));
      }
    },
  });

  async function choose(source: "camera" | "library") {
    setMessage(null);
    const uri = await pickPhoto(source);
    if (uri) setPhoto(uri);
    else if (source === "camera") setMessage(t("police.noPhoto"));
  }

  if (check.isPending) return <LoadingState label={t("common.loading")} />;
  if (failedToLoad(check)) {
    return <ErrorState message={friendlyMessage(check.error)} onRetry={() => void check.refetch()} />;
  }
  const view = policeView(check.data, istToday());

  return (
    <Screen scroll>
      <Card>
        <View style={styles.statusHead}>
          <View style={styles.bigIcon}>
            <ShieldCheck color={colors.tealInk} size={26} />
          </View>
          <Badge label={view.badge} tone={view.tone} />
        </View>
        <Text variant="heading">{view.title}</Text>
        <Text variant="body" color="inkMuted">
          {view.message}
        </Text>
      </Card>

      {view.canUpload ? (
        <Card>
          <Text variant="label" color="inkMuted">
            {t("police.howTitle")}
          </Text>
          {TIPS.map(({ key, Icon }) => (
            <View key={key} style={styles.tip}>
              <View style={styles.tipIcon}>
                <Icon color={colors.tealInk} size={16} />
              </View>
              <Text variant="body" style={styles.flex}>
                {t(key)}
              </Text>
            </View>
          ))}
          <PhotoTile
            label={view.uploadLabel}
            uri={photo}
            onCamera={() => void choose("camera")}
            onGallery={() => void choose("library")}
            aspectRatio={1.4}
            previewLabel={t("police.photoA11y")}
          />
          <Text variant="caption" color="inkMuted">
            {t("police.reviewTime")}
          </Text>
          {message ? (
            <Text variant="caption" color="coralInk" role="alert">
              {message}
            </Text>
          ) : null}
          <Button
            title={t("police.send")}
            variant="accent"
            block
            disabled={!photo}
            loading={submit.isPending}
            onPress={() => photo && submit.mutate(photo)}
          />
        </Card>
      ) : message ? (
        <Text variant="caption" color="coralInk" role="alert">
          {message}
        </Text>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  statusHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  bigIcon: {
    width: 48,
    height: 48,
    borderRadius: radii.pill,
    backgroundColor: colors.tealSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  tip: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  tipIcon: {
    width: 30,
    height: 30,
    borderRadius: radii.pill,
    backgroundColor: colors.tealSoft,
    alignItems: "center",
    justifyContent: "center",
  },
});
