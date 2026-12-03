import React from "react";
import { StyleSheet, View } from "react-native";
import { BadgeCheck } from "../ui/icons";
import { formatRupeesFromPaise, formatUtcToIst } from "../lib/format";
import { colors, spacing } from "../theme/tokens";
import { Badge, Card, Text } from "../ui";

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

export function categoryLabel(code: string): string {
  return code.replace(/_/g, " ");
}

export function JobTicketCard({ job, onPress }: JobTicketCardProps) {
  const left = job.slots - job.filledSlots;
  const pay = formatRupeesFromPaise(job.payPaise);
  const when = formatUtcToIst(job.startsAt);
  return (
    <Card
      onPress={onPress}
      // One clear sentence for screen readers instead of reading each fragment.
      accessibilityLabel={`${job.urgency === "normal" ? "" : `${job.urgency}, `}${job.title}, ${pay}, ${job.areaLabel}, ${when}, ${left} of ${job.slots} slots left`}
    >
      <View style={styles.row}>
        {job.urgency === "urgent" ? (
          <Badge label="Urgent" tone="coral" />
        ) : job.urgency === "today" ? (
          <Badge label="Today" tone="amber" />
        ) : (
          <Text variant="label" color="inkMuted">
            {categoryLabel(job.category)}
          </Text>
        )}
        <Text variant="caption" color="inkMuted">
          {left} of {job.slots} slots left
        </Text>
      </View>

      <Text variant="heading">{job.title}</Text>
      <Text variant="caption" color="inkMuted">
        {job.areaLabel} • {when}
      </Text>

      <View style={[styles.row, styles.footer]}>
        <Text variant="money">{pay}</Text>
        <View style={styles.client}>
          <Text variant="caption" color="tealInk">
            {job.clientName}
          </Text>
          {job.clientVerified ? (
            <BadgeCheck color={colors.teal} size={16} accessibilityLabel="KYC verified" />
          ) : null}
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  footer: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm },
  client: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
});
