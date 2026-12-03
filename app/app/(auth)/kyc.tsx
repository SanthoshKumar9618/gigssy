import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Image, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useKycStatus } from "../../src/api/queries";
import { formatUtcToIst } from "../../src/lib/format";
import { pickPhoto, uploadPhoto, UploadFailed } from "../../src/media/upload";
import { radii, spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, Chip, ErrorState, LoadingState, Screen, Text, TextField } from "../../src/ui";

type IdType = "pan" | "driving_licence" | "voter_id" | "aadhaar";

const ID_TYPES: { code: IdType; label: string }[] = [
  { code: "pan", label: "PAN" },
  { code: "driving_licence", label: "Driving licence" },
  { code: "voter_id", label: "Voter ID" },
  { code: "aadhaar", label: "Aadhaar" },
];

type Slot = "front" | "back" | "selfie";

function PhotoSlot({
  label,
  uri,
  onPick,
  selfie,
}: {
  label: string;
  uri: string | null;
  onPick: (uri: string) => void;
  selfie?: boolean;
}) {
  return (
    <Card>
      <Text variant="bodyStrong">{label}</Text>
      {uri ? <Image source={{ uri }} style={styles.preview} accessibilityLabel={`${label} photo`} /> : null}
      <View style={styles.row}>
        <Button
          title={uri ? "Retake" : "Take photo"}
          variant="secondary"
          onPress={() => void pickPhoto("camera", selfie).then((u) => u && onPick(u))}
        />
        {!selfie ? (
          <Button
            title="From gallery"
            variant="ghost"
            onPress={() => void pickPhoto("library").then((u) => u && onPick(u))}
          />
        ) : null}
      </View>
    </Card>
  );
}

export default function KycScreen() {
  const queryClient = useQueryClient();
  const status = useKycStatus();
  const [idType, setIdType] = useState<IdType>("pan");
  const [last4, setLast4] = useState("");
  const [photos, setPhotos] = useState<Record<Slot, string | null>>({ front: null, back: null, selfie: null });
  const [error, setError] = useState<string | null>(null);

  const submit = useMutation({
    mutationFn: async () => {
      const front = await uploadPhoto(photos.front!, "kyc_id_front");
      const back = photos.back ? await uploadPhoto(photos.back, "kyc_id_back") : null;
      const selfie = await uploadPhoto(photos.selfie!, "kyc_selfie");
      return api.post("/v1/kyc/submissions", {
        body: {
          id_type: idType,
          id_last4: last4.toUpperCase(),
          front_media_id: front,
          back_media_id: back,
          selfie_media_id: selfie,
        },
      });
    },
    onSuccess: (res) => {
      queryClient.setQueryData(queryKeys.kyc, res);
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
    onError: (err) =>
      setError(
        err instanceof UploadFailed
          ? "Couldn't upload the photo. Check your internet and try again."
          : friendlyMessage(err)
      ),
  });

  if (status.isPending) return <LoadingState label="Checking your verification…" />;
  if (status.isError) {
    return <ErrorState message={friendlyMessage(status.error)} onRetry={() => void status.refetch()} />;
  }

  const s = status.data;
  if (s.status === "approved" || s.status === "in_review") {
    return (
      <Screen scroll>
        <Text variant="title">Identity verification</Text>
        <Card>
          <Badge label={s.status === "approved" ? "Verified" : "In review"} tone={s.status === "approved" ? "teal" : "amber"} />
          <Text variant="body">
            {s.status === "approved"
              ? "Your ID is verified. You can apply for gigs and post them."
              : "Thanks! Our team is checking your documents, usually within a few hours."}
          </Text>
          {s.submitted_at ? (
            <Text variant="caption" color="inkMuted">
              Submitted {formatUtcToIst(s.submitted_at)}
            </Text>
          ) : null}
        </Card>
      </Screen>
    );
  }

  const ready = last4.length === 4 && photos.front && photos.selfie;

  return (
    <Screen scroll>
      <Text variant="title">Identity verification</Text>
      {s.status === "rejected" ? (
        <Card>
          <Badge label="Not accepted" tone="coral" />
          <Text variant="body">{s.reject_reason ?? "Please submit clearer photos."}</Text>
        </Card>
      ) : null}
      <Text variant="caption" color="inkMuted">
        We never store full ID numbers, only the last 4 characters. Photos are shrunk, location
        data is removed, and only our verification team can see them.
      </Text>

      <Text variant="label" color="inkMuted">
        ID type
      </Text>
      <View style={styles.chips}>
        {ID_TYPES.map((t) => (
          <Chip key={t.code} label={t.label} selected={idType === t.code} onPress={() => setIdType(t.code)} />
        ))}
      </View>

      <TextField
        label="Last 4 characters of the ID"
        value={last4}
        onChangeText={(v) => setLast4(v.replace(/[^0-9a-z]/gi, ""))}
        maxLength={4}
        autoCapitalize="characters"
      />

      <PhotoSlot label="ID front" uri={photos.front} onPick={(u) => setPhotos((p) => ({ ...p, front: u }))} />
      <PhotoSlot label="ID back (if it has one)" uri={photos.back} onPick={(u) => setPhotos((p) => ({ ...p, back: u }))} />
      <PhotoSlot label="Selfie" selfie uri={photos.selfie} onPick={(u) => setPhotos((p) => ({ ...p, selfie: u }))} />

      {error ? (
        <Text variant="caption" color="coralInk">
          {error}
        </Text>
      ) : null}
      <Button
        title="Submit for verification"
        variant="accent"
        block
        disabled={!ready}
        loading={submit.isPending}
        onPress={() => {
          setError(null);
          submit.mutate();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  row: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  preview: { width: "100%", aspectRatio: 1.6, borderRadius: radii.sm },
});
