import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { CANCEL_REASONS, type CancelReason } from "../lib/applicants";
import { spacing } from "../theme/tokens";
import { Button, Card, Chip, Text } from "../ui";

interface Props {
  acceptedCount: number;
  loading: boolean;
  onConfirm: (reason: CancelReason) => void;
}

/** "Cancel this gig" that asks why first. The reason goes to the server and the admin console. */
export function CancelGigCard({ acceptedCount, loading, onConfirm }: Props) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<CancelReason | null>(null);

  if (!open) return <Button title="Cancel this gig" variant="danger" block onPress={() => setOpen(true)} />;

  return (
    <Card>
      <Text variant="bodyStrong">Why are you cancelling?</Text>
      <Text variant="caption" color="inkMuted">
        {acceptedCount > 0
          ? `${acceptedCount === 1 ? "The person" : `The ${acceptedCount} people`} you accepted will be told, and paid unlocks are refunded.`
          : "Everyone who applied will be told the gig is cancelled."}
      </Text>
      <View style={styles.chips}>
        {CANCEL_REASONS.map((r) => (
          <Chip key={r.code} label={r.label} selected={reason === r.code} onPress={() => setReason(r.code)} />
        ))}
      </View>
      <View style={styles.chips}>
        <Button
          title="Cancel gig"
          variant="danger"
          disabled={!reason}
          loading={loading}
          onPress={() => reason && onConfirm(reason)}
        />
        <Button title="Keep it" variant="ghost" disabled={loading} onPress={() => setOpen(false)} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
});
