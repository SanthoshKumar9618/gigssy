import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { CANCEL_REASONS, type CancelReason } from "../lib/applicants";
import { spacing } from "../theme/tokens";
import { Button, Card, Chip, Text } from "../ui";
import { useT } from "../i18n";

interface Props {
  acceptedCount: number;
  loading: boolean;
  onConfirm: (reason: CancelReason) => void;
}

/** "Cancel this gig" that asks why first. The reason goes to the server and the admin console. */
export function CancelGigCard({ acceptedCount, loading, onConfirm }: Props) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<CancelReason | null>(null);

  if (!open) return <Button title={t("cancelCard.open")} variant="danger" block onPress={() => setOpen(true)} />;

  return (
    <Card>
      <Text variant="bodyStrong">{t("cancelCard.why")}</Text>
      <Text variant="caption" color="inkMuted">
        {acceptedCount > 0
          ? acceptedCount === 1
            ? t("cancelCard.oneAccepted")
            : t("cancelCard.manyAccepted", { count: acceptedCount })
          : t("cancelCard.noneAccepted")}
      </Text>
      <View style={styles.chips}>
        {CANCEL_REASONS.map((r) => (
          <Chip key={r.code} label={t(`cancel.${r.code}`)} selected={reason === r.code} onPress={() => setReason(r.code)} />
        ))}
      </View>
      <View style={styles.chips}>
        <Button
          title={t("cancelCard.confirm")}
          variant="danger"
          grow
          disabled={!reason}
          loading={loading}
          onPress={() => reason && onConfirm(reason)}
        />
        <Button title={t("cancelCard.keep")} variant="ghost" grow disabled={loading} onPress={() => setOpen(false)} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
});
