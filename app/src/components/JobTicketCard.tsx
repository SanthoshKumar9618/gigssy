import React from "react";
import { StyleSheet, View } from "react-native";
import type { Schemas } from "../api/types";
import { BadgeCheck } from "../ui/icons";
import { formatRupeesFromPaise, formatUtcToIst, payUnitLabel } from "../lib/format";
import { colors, spacing } from "../theme/tokens";
import { Badge, Card, Text } from "../ui";
import { PosterAvatar } from "./PosterAvatar";

export interface JobTicketItem {
  id: string;
  title: string;
  category: string;
  areaLabel: string;
  payPaise: number;
  payUnit: string;
  slots: number;
  filledSlots: number;
  urgency: "normal" | "today" | "urgent";
  startsAt: string;
  clientName: string;
  clientVerified: boolean;
  clientRating: number | null;
  /** The poster, for their photo. Null if the API didn't send one (older server). */
  clientId: string | null;
}

interface JobTicketCardProps {
  job: JobTicketItem;
  onPress: () => void;
}

/** One `GET /v1/jobs` item -> the ticket's props. Distance is shown with the area name. */
export function feedItemToTicket(j: Schemas["FeedItemOut"]): JobTicketItem {
  return {
    id: j.job_id,
    title: j.title,
    category: j.category,
    areaLabel: `${j.area_label} • ${j.distance_km.toFixed(1)} km`,
    payPaise: j.pay_paise,
    payUnit: j.pay_unit,
    slots: j.slots,
    filledSlots: j.filled_slots,
    urgency: j.urgency === "urgent" || j.urgency === "today" ? j.urgency : "normal",
    startsAt: j.starts_at,
    clientName: j.client_name ?? "Client",
    clientVerified: j.client_verified,
    clientRating: j.client_rating,
    clientId: j.client_id ?? null,
  };
}

export function categoryLabel(code: string): string {
  return code.replace(/_/g, " ");
}

export function JobTicketCard({ job, onPress }: JobTicketCardProps) {
  const left = Math.max(job.slots - job.filledSlots, 0);
  const pay = formatRupeesFromPaise(job.payPaise);
  const unit = payUnitLabel(job.payUnit);
  const when = formatUtcToIst(job.startsAt);
  return (
    <Card
      onPress={onPress}
      // One clear sentence for screen readers instead of reading each fragment.
      accessibilityLabel={[
        job.urgency === "normal" ? null : job.urgency,
        job.title,
        `${pay} ${unit}`,
        job.areaLabel,
        when,
        `${left} of ${job.slots} slots left`,
        `posted by ${job.clientName}`,
        job.clientVerified ? "KYC verified" : null,
        job.clientRating != null ? `rated ${job.clientRating.toFixed(1)} out of 5` : null,
      ]
        .filter(Boolean)
        .join(", ")}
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
        <View style={styles.pay}>
          <Text variant="money">{pay}</Text>
          <Text variant="caption" color="inkMuted">
            {unit}
          </Text>
        </View>
        <View style={styles.client}>
          <PosterAvatar userId={job.clientId} name={job.clientName} />
          <Text variant="caption" color="tealInk" style={styles.name}>
            {job.clientName}
          </Text>
          {job.clientVerified ? (
            <BadgeCheck color={colors.teal} size={16} accessibilityLabel="KYC verified" />
          ) : null}
          {job.clientRating != null ? (
            <Text variant="caption" color="inkMuted">
              ★ {job.clientRating.toFixed(1)}
            </Text>
          ) : null}
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  pay: { flexDirection: "row", alignItems: "baseline", gap: spacing.xs },
  name: { flexShrink: 1 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, justifyContent: "space-between", alignItems: "center" },
  footer: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm },
  client: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexShrink: 1 },
});
