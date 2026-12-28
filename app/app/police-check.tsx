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
import { ArrowRight, Check, Shield } from "../src/ui/icons";
import { Badge, BottomBar, Button, Card, ErrorState, HeroGradient, LoadingState, Screen, Text } from "../src/ui";
import { type StringKey, useT } from "../src/i18n";

/** U6: the photo advice as three scannable tips instead of one sentence. */
const TIPS: StringKey[] = ["police.tipFlat", "police.tipReadable", "police.tipPrivate"];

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

  const problem = message ? (
    <Text variant="caption" color="coralInk" role="alert">
      {message}
    </Text>
  ) : null;

  return (
    <View style={styles.page}>
      <Screen scroll edges={[]}>
        <HeroGradient style={styles.hero}>
          <View style={styles.statusHead}>
            <View style={styles.bigIcon}>
              <Shield color={colors.onPrimary} size={24} />
            </View>
            <Badge label={view.badge} tone={view.tone} />
          </View>
          <Text variant="heading">{view.title}</Text>
          <Text variant="body" color="inkMuted">
            {view.message}
          </Text>
        </HeroGradient>

        {view.canUpload ? (
          <>
            <Card>
              <Text variant="label" color="inkMuted">
                {t("police.howTitle")}
              </Text>
              {TIPS.map((key) => (
                <View key={key} style={styles.tip}>
                  <View style={styles.tipIcon}>
                    <Check color={colors.tealInk} size={14} />
                  </View>
                  <Text variant="body" style={styles.flex}>
                    {t(key)}
                  </Text>
                </View>
              ))}
            </Card>
            <PhotoTile
              label={view.uploadLabel}
              uri={photo}
              onCamera={() => void choose("camera")}
              onGallery={() => void choose("library")}
              aspectRatio={1.4}
              previewLabel={t("police.photoA11y")}
            />
          </>
        ) : (
          problem
        )}
      </Screen>
      {view.canUpload ? (
        <BottomBar>
          {problem ?? (
            <Text variant="caption" color="inkMuted">
              {t("police.reviewTime")}
            </Text>
          )}
          <Button
            title={t("police.send")}
            variant="accent"
            block
            disabled={!photo}
            loading={submit.isPending}
            iconAfter={<ArrowRight color={photo ? colors.onPrimary : colors.inkMuted} size={18} />}
            onPress={() => photo && submit.mutate(photo)}
          />
        </BottomBar>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  hero: { gap: spacing.sm + 4, padding: spacing.md + 2, borderRadius: radii.card },
  statusHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  bigIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: colors.amber,
    alignItems: "center",
    justifyContent: "center",
  },
  tip: { flexDirection: "row", gap: spacing.sm + 2 },
  tipIcon: {
    width: 24,
    height: 24,
    borderRadius: radii.sm,
    backgroundColor: colors.tealSoft,
    alignItems: "center",
    justifyContent: "center",
  },
});
