import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { Presence } from "../api/presence";
import type { Schemas } from "../api/types";
import { applicationStatusInfo } from "../lib/applicants";
import type { NoShowState } from "../lib/finishGig";
import { formatStart } from "../lib/format";
import { presenceText } from "../lib/presence";
import { colors, fonts, spacing } from "../theme/tokens";
import { Badge, Button, Card, Text, TextLink } from "../ui";
import { Check, ChevronRight, ShieldCheck } from "../ui/icons";
import { useT } from "../i18n";
import { PosterAvatar } from "./PosterAvatar";
import { PresenceLine } from "./PresenceLine";

interface Props {
  applicant: Schemas["ApplicantOut"];
  /** Nothing when they hide it. */
  presence?: Presence;
  /** False when the gig is full or no longer open: Accept is hidden, Decline stays. */
  acceptAllowed: boolean;
  busy: "accept" | "decline" | null;
  disabled: boolean;
  onAccept: () => void;
  onDecline: () => void;
  onChat: () => void;
  /** F4.1: "Didn't show up" for an accepted worker, from start + 30 min. */
  noShow?: NoShowState;
  noShowBusy?: boolean;
  onNoShow?: () => void;
  /** F4.2: opens Report or block for this person. */
  onReport?: () => void;
  /** Step 6.1: opens this person's public page with their reviews. */
  onOpen: () => void;
}

/** One person who applied to the client's gig: photo, badges, note and the decision buttons. */
export function ApplicantCard({
  applicant: a,
  presence,
  acceptAllowed,
  busy,
  disabled,
  onAccept,
  onDecline,
  onChat,
  noShow,
  noShowBusy,
  onNoShow,
  onReport,
  onOpen,
}: Props) {
  const { t } = useT();
  const status = applicationStatusInfo(a.status);
  const name = a.display_name ?? t("applicant.someone");
  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t("person.open", { name })}${a.id_verified ? `, ${t("job.idVerified")}` : ""}${presence ? `, ${presenceText(presence)}` : ""}`}
        onPress={onOpen}
        style={({ pressed }) => [styles.head, pressed && styles.pressed]}
      >
        <PosterAvatar userId={a.freelancer_id} name={name} size={48} />
        <View style={styles.flex}>
          <View style={styles.name}>
            <Text variant="bodyStrong" style={styles.strong}>
              {name}
            </Text>
            {a.id_verified ? (
              <View accessible accessibilityRole="image" accessibilityLabel={t("job.idVerified")}>
                <ShieldCheck color={colors.teal} size={16} />
              </View>
            ) : null}
          </View>
          <PresenceLine presence={presence} />
          <Text variant="caption" color="inkMuted">
            {a.rating_avg != null ? `★ ${a.rating_avg.toFixed(1)} · ` : t("applicant.noRatings")}
            {a.jobs_done === 1 ? t("applicant.oneGig") : t("profile.gigsDone", { count: a.jobs_done })}
          </Text>
        </View>
        {/* U5: a pending card's buttons say it all; the pill shows only once decided. */}
        {a.status !== "pending" ? <Badge label={status.label} tone={status.tone} /> : null}
        <ChevronRight color={colors.inkMuted} size={18} />
      </Pressable>
      {a.arrived_at ? (
        <Text variant="caption" color="tealInk">
          {t("applicant.arrived", { when: formatStart(a.arrived_at) })}
        </Text>
      ) : null}
      {a.note ? (
        <View style={styles.note}>
          <Text variant="body">“{a.note}”</Text>
        </View>
      ) : null}
      {a.status === "pending" ? (
        // U5: Decline | Accept side by side; Accept wider and on the thumb side.
        <View style={styles.decide}>
          <View style={styles.flex}>
            <Button title={t("job.decline")} variant="secondary" block loading={busy === "decline"} disabled={disabled} onPress={onDecline} />
          </View>
          {acceptAllowed ? (
            <View style={styles.wide}>
              <Button
                title={t("applicant.accept")}
                variant="accent"
                block
                loading={busy === "accept"}
                disabled={disabled}
                iconAfter={<Check color={disabled ? colors.inkMuted : colors.onPrimary} size={18} />}
                onPress={onAccept}
              />
            </View>
          ) : null}
        </View>
      ) : a.status === "accepted" || a.status === "unlocked" ? (
        <View style={styles.badges}>
          <Button title={t("job.openChat")} variant="secondary" grow onPress={onChat} />
          {noShow?.kind === "allowed" && onNoShow ? (
            <Button title={t("applicant.noShowButton")} variant="ghost" grow loading={noShowBusy} disabled={disabled} onPress={onNoShow} />
          ) : null}
        </View>
      ) : null}
      {noShow?.kind === "later" && (a.status === "accepted" || a.status === "unlocked") ? (
        <Text variant="caption" color="inkMuted">
          {t("applicant.noShowLater", { when: formatStart(noShow.at.toISOString()) })}
        </Text>
      ) : null}
      {onReport ? <TextLink title={t("job.reportBlock")} onPress={onReport} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4 },
  pressed: { opacity: 0.7 },
  name: { flexDirection: "row", alignItems: "center", gap: 6 },
  strong: { flexShrink: 1, fontFamily: fonts.sansBold, fontSize: 16 },
  flex: { flex: 1 },
  wide: { flex: 1.4 },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
  note: { marginTop: spacing.sm, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: colors.paper },
  decide: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.sm },
});
