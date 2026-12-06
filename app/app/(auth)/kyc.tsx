import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Image, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useKycStatus } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { formatUtcToIst } from "../../src/lib/format";
import {
  KYC_CONSENT_TEXT,
  KYC_CONSENT_VERSION,
  missingForSubmit,
  progressLabel,
  rejectText,
  uploadPlan,
  type Slot,
} from "../../src/lib/kyc";
import { pickPhoto, uploadPhoto, UploadFailed } from "../../src/media/upload";
import { radii, spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, Checkbox, Chip, ErrorState, LoadingState, Screen, Text, TextField } from "../../src/ui";

type IdType = "pan" | "driving_licence" | "voter_id" | "aadhaar";

const ID_TYPES: { code: IdType; label: string }[] = [
  { code: "pan", label: "PAN" },
  { code: "driving_licence", label: "Driving licence" },
  { code: "voter_id", label: "Voter ID" },
  { code: "aadhaar", label: "Aadhaar" },
];

const EMPTY: Record<Slot, string | null> = { front: null, back: null, selfie: null, business: null };

function PhotoSlot({
  label,
  hint,
  uri,
  onPick,
  selfie,
}: {
  label: string;
  hint?: string;
  uri: string | null;
  onPick: (uri: string) => void;
  selfie?: boolean;
}) {
  return (
    <Card>
      <Text variant="bodyStrong">{label}</Text>
      {hint ? (
        <Text variant="caption" color="inkMuted">
          {hint}
        </Text>
      ) : null}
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

function uploadMessage(err: unknown): string {
  if (err instanceof UploadFailed) {
    if (err.status === 413) return "That photo is too large. Retake it and try again.";
    if (err.status === 403) return "The upload link expired. Tap Submit again.";
    return "Couldn't upload the photo. Check your internet and try again.";
  }
  return friendlyMessage(err);
}

/**
 * KYC (F1): pick the ID type, photos of the ID and a selfie, agree to the check, submit.
 * Then one of three status screens: in review (refreshes itself), verified, or not
 * accepted with the reason and the form again.
 */
export default function KycScreen() {
  const queryClient = useQueryClient();
  const status = useKycStatus();
  const [idType, setIdType] = useState<IdType>("pan");
  const [last4, setLast4] = useState("");
  const [photos, setPhotos] = useState<Record<Slot, string | null>>(EMPTY);
  const [consent, setConsent] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const setPhoto = (slot: Slot) => (uri: string) => setPhotos((p) => ({ ...p, [slot]: uri }));

  const submit = useMutation({
    mutationFn: async () => {
      // DPDP: record the consent first, so no photo is processed without it.
      await api.post("/v1/me/consents", {
        body: { purpose: "kyc_processing", version: KYC_CONSENT_VERSION },
      });
      const plan = uploadPlan(photos);
      const ids: Partial<Record<Slot, string>> = {};
      for (const [i, item] of plan.entries()) {
        setProgress(progressLabel(i, plan.length));
        ids[item.slot] = await uploadPhoto(item.uri, item.purpose);
      }
      setProgress(progressLabel(plan.length, plan.length));
      return api.post("/v1/kyc/submissions", {
        body: {
          id_type: idType,
          id_last4: last4.toUpperCase(),
          front_media_id: ids.front!,
          back_media_id: ids.back ?? null,
          selfie_media_id: ids.selfie!,
          business_proof_media_id: ids.business ?? null,
        },
      });
    },
    onSuccess: (res) => {
      queryClient.setQueryData(queryKeys.kyc, res);
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
      setPhotos(EMPTY);
    },
    onError: (err) => setError(uploadMessage(err)),
    onSettled: () => setProgress(null),
  });

  if (status.isPending) return <LoadingState label="Checking your verification…" />;
  if (failedToLoad(status)) {
    return <ErrorState message={friendlyMessage(status.error)} onRetry={() => void status.refetch()} />;
  }

  const s = status.data;

  if (s.status === "approved") {
    return (
      <Screen scroll>
        <Text variant="title">Identity verification</Text>
        <Card>
          <Badge label="Verified" tone="teal" />
          <Text variant="body">Your ID is verified. You can apply for gigs and post them.</Text>
          {s.decided_at ? (
            <Text variant="caption" color="inkMuted">
              Verified {formatUtcToIst(s.decided_at)}
            </Text>
          ) : null}
        </Card>
      </Screen>
    );
  }

  if (s.status === "in_review") {
    return (
      <Screen scroll>
        <Text variant="title">Identity verification</Text>
        <Card>
          <Badge label="In review" tone="amber" />
          <Text variant="body">
            Thanks! Our team is checking your documents, usually within a few hours. You'll get an
            alert when it's done.
          </Text>
          {s.submitted_at ? (
            <Text variant="caption" color="inkMuted">
              Submitted {formatUtcToIst(s.submitted_at)}
            </Text>
          ) : null}
          <Button
            title="Check again"
            variant="secondary"
            loading={status.isFetching}
            onPress={() => void status.refetch()}
          />
        </Card>
      </Screen>
    );
  }

  const missing = missingForSubmit(last4, photos, consent);

  return (
    <Screen scroll>
      <Text variant="title">Identity verification</Text>
      {s.status === "rejected" ? (
        <Card>
          <Badge label="Not accepted" tone="coral" />
          <Text variant="body">{rejectText(s.reject_reason)}</Text>
          {s.decided_at ? (
            <Text variant="caption" color="inkMuted">
              Checked {formatUtcToIst(s.decided_at)}
            </Text>
          ) : null}
        </Card>
      ) : (
        <Text variant="body" color="inkMuted">
          Verified people can apply for gigs and post them. It takes about 2 minutes.
        </Text>
      )}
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

      <PhotoSlot label="ID front" hint="All four corners in the photo, no glare." uri={photos.front} onPick={setPhoto("front")} />
      <PhotoSlot label="ID back (if it has one)" uri={photos.back} onPick={setPhoto("back")} />
      <PhotoSlot label="Selfie" hint="Face the camera, no cap or sunglasses." selfie uri={photos.selfie} onPick={setPhoto("selfie")} />
      <PhotoSlot
        label="Business proof (only if you hire for a business)"
        hint="GST certificate, shop licence or similar."
        uri={photos.business}
        onPick={setPhoto("business")}
      />

      <Checkbox label={KYC_CONSENT_TEXT} checked={consent} onChange={setConsent} />

      {error ? (
        <Text variant="caption" color="coralInk" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      {progress ? (
        <Text variant="caption" color="inkMuted" accessibilityLiveRegion="polite">
          {progress}
        </Text>
      ) : missing ? (
        <Text variant="caption" color="inkMuted">
          {missing}
        </Text>
      ) : null}
      <Button
        title={s.status === "rejected" ? "Submit again" : "Submit for verification"}
        variant="accent"
        block
        disabled={missing != null}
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
