import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../api/client";
import { api } from "../api/instance";
import { queryKeys } from "../api/queries";
import { pickPhoto, uploadPhoto } from "../media/upload";
import { spacing } from "../theme/tokens";
import { Button, Card, Text } from "../ui";

// Panoramas are wide: keep enough pixels to look around (the API strips EXIF/GPS on complete).
const PANO_MAX_WIDTH = 4096;

interface Props {
  jobId: string;
  hasPano: boolean;
  onView: () => void;
}

/** The client's own gig: add, replace, view or remove the 360° entrance photo. */
export function PanoManager({ jobId, hasPano, onView }: Props) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.pano(jobId) });
  };

  const upload = useMutation({
    mutationFn: async () => {
      const uri = await pickPhoto("library");
      if (!uri) return false; // the person backed out of the picker
      const mediaId = await uploadPhoto(uri, "job_360", PANO_MAX_WIDTH);
      await api.put("/v1/jobs/{job_id}/pano", { path: { job_id: jobId }, body: { media_id: mediaId } });
      return true;
    },
    onSuccess: (done) => done && refresh(),
    onError: (err) => setError(friendlyMessage(err)),
  });

  const remove = useMutation({
    mutationFn: () => api.delete("/v1/jobs/{job_id}/pano", { path: { job_id: jobId } }),
    onSuccess: refresh,
    onError: (err) => setError(friendlyMessage(err)),
  });

  function confirmRemove() {
    Alert.alert("Remove the 360° photo?", "Workers who unlock will see only the address.", [
      { text: "Keep", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => remove.mutate() },
    ]);
  }

  const busy = upload.isPending || remove.isPending;
  return (
    <Card>
      <Text variant="label" color="inkMuted">
        360° entrance photo
      </Text>
      <Text variant="caption" color="inkMuted">
        {hasPano
          ? "Shown only to the person you accept, after they unlock."
          : "Helps the worker find the right gate. Take it with your camera's Panorama mode, then pick it here."}
      </Text>
      {error ? (
        <Text variant="caption" color="coralInk" role="alert">
          {error}
        </Text>
      ) : null}
      <View style={styles.row}>
        <Button
          title={hasPano ? "Replace photo" : "Add 360° photo"}
          variant="secondary"
          loading={upload.isPending}
          disabled={busy}
          onPress={() => {
            setError(null);
            upload.mutate();
          }}
        />
        {hasPano ? <Button title="View" variant="ghost" disabled={busy} onPress={onView} /> : null}
        {hasPano ? (
          <Button title="Remove" variant="ghost" loading={remove.isPending} disabled={busy} onPress={confirmRemove} />
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
});
