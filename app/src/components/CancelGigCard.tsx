import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { CANCEL_REASONS, type CancelReason } from "../lib/applicants";
import { colors, shadows, spacing, touch } from "../theme/tokens";
import { Button, Sheet, Text, TextLink } from "../ui";
import { TriangleAlert } from "../ui/icons";
import { useT } from "../i18n";

interface Props {
  /** The gig's name, so nobody cancels the wrong one. */
  title: string;
  acceptedCount: number;
  loading: boolean;
  /** A quiet link in place of the button, on a page about something else. */
  link?: boolean;
  onConfirm: (reason: CancelReason) => void;
}

/** "Cancel this gig" that asks why first. The reason goes to the server and the admin console. */
export function CancelGigCard({ title, acceptedCount, loading, link, onConfirm }: Props) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<CancelReason | null>(null);

  return (
    <>
      {link ? (
        <TextLink title={t("cancelCard.open")} color="coralInk" onPress={() => setOpen(true)} />
      ) : (
        <Button title={t("cancelCard.open")} variant="danger" block onPress={() => setOpen(true)} />
      )}
      <Sheet
        visible={open}
        onClose={() => setOpen(false)}
        busy={loading}
        footer={
          <>
            <Button
              title={t("cancelCard.confirm")}
              variant="destructive"
              block
              disabled={!reason}
              loading={loading}
              onPress={() => reason && onConfirm(reason)}
            />
            <Button title={t("cancelCard.keep")} variant="secondary" block disabled={loading} onPress={() => setOpen(false)} />
          </>
        }
      >
        <View>
          <Text variant="title" role="heading">
            {t("cancelCard.why")}
          </Text>
          <Text variant="caption" color="inkMuted">
            {title}
          </Text>
        </View>
        <View role="radiogroup" style={styles.list}>
          {CANCEL_REASONS.map((r) => {
            const on = reason === r.code;
            return (
              <Pressable
                key={r.code}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={t(`cancel.${r.code}`)}
                disabled={loading}
                onPress={() => setReason(r.code)}
                style={[styles.row, on && styles.rowOn]}
              >
                <View style={[styles.ring, on && styles.ringOn]}>{on ? <View style={styles.dot} /> : null}</View>
                <Text variant="body" style={styles.flex}>
                  {t(`cancel.${r.code}`)}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View style={styles.warn}>
          <TriangleAlert color={colors.amberInk} size={18} />
          <Text variant="caption" color="amberInk" style={styles.flex}>
            {acceptedCount > 0
              ? acceptedCount === 1
                ? t("cancelCard.oneAccepted")
                : t("cancelCard.manyAccepted", { count: acceptedCount })
              : t("cancelCard.noneAccepted")}
          </Text>
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { gap: spacing.sm },
  row: {
    minHeight: touch.minHeight,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 4,
    paddingHorizontal: 14,
    paddingVertical: spacing.sm,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.surface,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  rowOn: { borderColor: colors.coralInk },
  ring: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.inkMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  ringOn: { borderColor: colors.coralInk },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.coralInk },
  warn: { flexDirection: "row", gap: spacing.sm + 2, padding: spacing.sm + 4, borderRadius: 16, backgroundColor: colors.amberSoft },
});
