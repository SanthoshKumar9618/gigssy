import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { formatRupeesFromPaise, formatUtcToIst } from "../api/client";
import { colors, radii, spacing } from "../theme/tokens";

export interface JobTicketItem {
  id: string;
  title: string;
  category: string;
  areaLabel: string;
  payPaise: number;
  slots: number;
  filledSlots: number;
  urgency: "normal" | "today" | "urgent";
  startsAt: string;
  clientName: string;
  clientVerified: boolean;
}

interface JobTicketCardProps {
  job: JobTicketItem;
  onPress: () => void;
}

export function JobTicketCard({ job, onPress }: JobTicketCardProps) {
  return (
    <Pressable style={styles.card} onPress={onPress}>
      <View style={styles.topRow}>
        {job.urgency !== "normal" ? (
          <View style={[styles.badge, job.urgency === "urgent" ? styles.urgent : styles.today]}>
            <Text style={styles.badgeText}>{job.urgency.toUpperCase()}</Text>
          </View>
        ) : (
          <Text style={styles.category}>{job.category.replace("_", " ")}</Text>
        )}
        <Text style={styles.slots}>
          {job.slots - job.filledSlots} of {job.slots} slots left
        </Text>
      </View>

      <Text style={styles.title}>{job.title}</Text>
      <Text style={styles.meta}>
        {job.areaLabel} • {formatUtcToIst(job.startsAt)}
      </Text>

      <View style={styles.footer}>
        <Text style={styles.pay}>{formatRupeesFromPaise(job.payPaise)}</Text>
        <Text style={styles.client}>
          {job.clientName} {job.clientVerified ? "✓ KYC" : ""}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radii.pill },
  urgent: { backgroundColor: colors.coralSoft },
  today: { backgroundColor: colors.amberSoft },
  badgeText: { fontSize: 11, fontWeight: "700", color: colors.ink },
  category: { fontSize: 12, color: colors.inkMuted, textTransform: "uppercase" },
  slots: { fontSize: 12, color: colors.inkMuted },
  title: { fontSize: 16, fontWeight: "700", color: colors.ink },
  meta: { fontSize: 13, color: colors.inkMuted },
  footer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
  },
  pay: { fontSize: 16, fontWeight: "700", color: colors.ink },
  client: { fontSize: 13, fontWeight: "600", color: colors.teal },
});
