import React from "react";
import { StyleSheet, View } from "react-native";
import type { Schemas } from "../api/types";
import { BadgeCheck, Clock, MapPin } from "../ui/icons";
import { formatRupeesFromPaise, formatStart, payUnitLabel } from "../lib/format";
import { colors, fonts, radii, spacing } from "../theme/tokens";
import { Badge, Card, Text, TicketDivider } from "../ui";
import { CategoryIcon, categoryStyle } from "./CategoryIcon";
import { PosterAvatar } from "./PosterAvatar";
import { translate, useT } from "../i18n";

export interface JobTicketItem {
  id: string;
  title: string;
  category: string;
  areaLabel: string;
  /** Kilometres to the gig's approximate place (up to 0.4 km off); null where the list has none. */
  distanceKm: number | null;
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

const PADDING = spacing.md;

interface JobTicketCardProps {
  job: JobTicketItem;
  onPress: () => void;
}

/** One `GET /v1/jobs` item -> the ticket's props. Distance stands next to the area. */
export function feedItemToTicket(j: Schemas["FeedItemOut"]): JobTicketItem {
  return {
    id: j.job_id,
    title: j.title,
    category: j.category,
    areaLabel: j.area_label,
    distanceKm: j.distance_km,
    payPaise: j.pay_paise,
    payUnit: j.pay_unit,
    slots: j.slots,
    filledSlots: j.filled_slots,
    urgency: j.urgency === "urgent" || j.urgency === "today" ? j.urgency : "normal",
    startsAt: j.starts_at,
    clientName: j.client_name ?? translate("chats.client"),
    clientVerified: j.client_verified,
    clientRating: j.client_rating,
    clientId: j.client_id ?? null,
  };
}

export function categoryLabel(code: string): string {
  return code.replace(/_/g, " ");
}

export function JobTicketCard({ job, onPress }: JobTicketCardProps) {
  const { t } = useT();
  const left = Math.max(job.slots - job.filledSlots, 0);
  const filledShare = job.slots > 0 ? Math.min(job.filledSlots / job.slots, 1) : 0;
  const pay = formatRupeesFromPaise(job.payPaise);
  const unit = payUnitLabel(job.payUnit);
  const when = formatStart(job.startsAt);
  const slotsLeft = job.slots === 1 && left === 1 ? t("ticket.oneSlotLeft") : t("ticket.slotsLeft", { left, slots: job.slots });
  // Closer than the place itself is known would be a made-up precision.
  const distance = job.distanceKm != null ? t("ticket.distance", { km: Math.max(job.distanceKm, 0.5).toFixed(1) }) : null;
  return (
    <Card
      onPress={onPress}
      style={styles.card}
      // One clear sentence for screen readers instead of reading each fragment.
      accessibilityLabel={[
        job.urgency === "normal" ? null : job.urgency === "urgent" ? t("job.urgent") : t("job.today"),
        job.title,
        `${pay} ${unit}`,
        distance ? `${job.areaLabel}, ${distance}` : job.areaLabel,
        when,
        slotsLeft,
        t("ticket.postedBy", { name: job.clientName }),
        job.clientVerified ? t("profile.kycVerified") : null,
        job.clientRating != null ? t("ticket.rated", { rating: job.clientRating.toFixed(1) }) : null,
      ]
        .filter(Boolean)
        .join(", ")}
    >
      <View style={styles.top}>
        {/* Colour-coded work: the tile tells categories apart at a glance; the name is still
            written, so colour never carries the meaning alone. */}
        <CategoryIcon code={job.category} size="lg" />
        <View style={styles.words}>
          <View style={styles.tags}>
            <Text variant="label" style={[styles.category, { color: categoryStyle(job.category).fg }]}>
              {categoryLabel(job.category)}
            </Text>
            {job.urgency === "urgent" ? (
              <Badge label={t("job.urgent")} tone="coral" />
            ) : job.urgency === "today" ? (
              <Badge label={t("job.today")} tone="amber" />
            ) : null}
          </View>
          <Text variant="heading" style={styles.title}>
            {job.title}
          </Text>
          <View style={styles.meta}>
            <View style={styles.metaItem}>
              <MapPin color={colors.inkMuted} size={14} />
              <Text variant="caption" color="inkMuted" style={styles.shrink}>
                {distance ? `${job.areaLabel} · ${distance}` : job.areaLabel}
              </Text>
            </View>
            <View style={styles.metaItem}>
              <Clock color={colors.inkMuted} size={14} />
              <Text variant="caption" color="inkMuted" style={styles.shrink}>
                {when}
              </Text>
            </View>
          </View>
        </View>
      </View>

      <TicketDivider bleed={PADDING} />

      <View style={styles.footer}>
        <View style={styles.pay}>
          <Text variant="moneyLarge">{pay}</Text>
          <Text variant="caption" color="inkMuted">
            {unit}
          </Text>
        </View>
        <View style={styles.spots}>
          <Text variant="caption" color={left > 0 ? "amberInk" : "inkMuted"} style={styles.spotsText}>
            {slotsLeft}
          </Text>
          <View style={styles.meter} testID="spots-meter">
            <View style={[styles.meterFill, { width: `${Math.round(filledShare * 100)}%` }]} />
          </View>
        </View>
      </View>

      <View style={styles.client}>
        <PosterAvatar userId={job.clientId} name={job.clientName} size={26} />
        <Text variant="caption" color="ink" style={[styles.name, styles.strong]}>
          {job.clientName}
        </Text>
        {job.clientVerified ? (
          <BadgeCheck color={colors.teal} size={16} accessibilityLabel={t("profile.kycVerified")} />
        ) : null}
        {job.clientRating != null ? (
          <Text variant="caption" color="inkMuted">
            ★ {job.clientRating.toFixed(1)}
          </Text>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm + 4, padding: PADDING },
  top: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm + 4 },
  words: { flex: 1, gap: spacing.xs },
  tags: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  category: { flexShrink: 1 },
  title: { fontFamily: fonts.sansBold, lineHeight: 23 },
  meta: { flexDirection: "row", flexWrap: "wrap", columnGap: 10, rowGap: spacing.xs },
  metaItem: { flexDirection: "row", alignItems: "center", gap: spacing.xs, maxWidth: "100%" },
  shrink: { flexShrink: 1 },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm + 4,
  },
  pay: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: spacing.xs, flexShrink: 1 },
  spots: { alignItems: "flex-end", gap: 5, flexShrink: 1 },
  spotsText: { fontFamily: fonts.sansBold, fontSize: 12, lineHeight: 16, textAlign: "right" },
  meter: { width: 88, height: 6, borderRadius: radii.pill, backgroundColor: colors.surfaceMuted, overflow: "hidden" },
  meterFill: { height: "100%", backgroundColor: colors.amberDeep },
  name: { flexShrink: 1 },
  strong: { fontFamily: fonts.sansSemi },
  client: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
});
