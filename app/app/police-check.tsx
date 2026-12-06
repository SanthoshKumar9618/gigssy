import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Image, StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, usePoliceCheck } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { istToday, policeView } from "../src/lib/policeCheck";
import { pickPhoto, uploadPhoto } from "../src/media/upload";
import { radii, spacing } from "../src/theme/tokens";
import { Badge, Button, Card, ErrorState, LoadingState, Screen, Text } from "../src/ui";

/**
 * Profile → Police verification (F4.3). Status, expiry, and the certificate upload.
 * The photo goes straight to storage (signed link); the server strips EXIF and only staff can
 * open it, through an audited view.
 */
export default function PoliceCheckScreen() {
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
        setMessage("You already have a certificate in review. We'll notify you when it's checked.");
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
    else if (source === "camera") setMessage("No photo taken. Allow camera access in Settings, or choose from your gallery.");
  }

  if (check.isPending) return <LoadingState label="Loading…" />;
  if (failedToLoad(check)) {
    return <ErrorState message={friendlyMessage(check.error)} onRetry={() => void check.refetch()} />;
  }
  const view = policeView(check.data, istToday());

  return (
    <Screen scroll>
      <Card>
        <Badge label={view.badge} tone={view.tone} />
        <Text variant="heading">{view.title}</Text>
        <Text variant="body" color="inkMuted">
          {view.message}
        </Text>
      </Card>

      {view.canUpload ? (
        <Card>
          <Text variant="bodyStrong">{view.uploadLabel}</Text>
          <Text variant="caption" color="inkMuted">
            Lay it flat in good light. Your full name, the date and the police seal must be readable. Only Gigssy's
            safety team can see it.
          </Text>
          {photo ? (
            <Image
              source={{ uri: photo }}
              style={styles.preview}
              resizeMode="contain"
              accessibilityLabel="Your certificate photo"
            />
          ) : null}
          <View style={styles.row}>
            <Button title={photo ? "Retake" : "Take photo"} variant="secondary" onPress={() => void choose("camera")} />
            <Button title="From gallery" variant="ghost" onPress={() => void choose("library")} />
          </View>
          {message ? (
            <Text variant="caption" color="coralInk" role="alert">
              {message}
            </Text>
          ) : null}
          <Button
            title="Send for review"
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
  row: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  preview: { width: "100%", height: 220, borderRadius: radii.md },
});
