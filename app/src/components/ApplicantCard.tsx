import React from "react";
import { StyleSheet, View } from "react-native";
import type { Schemas } from "../api/types";
import { applicationStatusInfo } from "../lib/applicants";
import type { NoShowState } from "../lib/finishGig";
import { formatUtcToIst } from "../lib/format";
import { spacing } from "../theme/tokens";
import { Badge, Button, Card, Text, TextLink } from "../ui";
import { useT } from "../i18n";
import { PosterAvatar } from "./PosterAvatar";

interface Props {
  applicant: Schemas["ApplicantOut"];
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
}

/** One person who applied to the client's gig: photo, badges, note and the decision buttons. */
export function ApplicantCard({
  applicant: a,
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
}: Props) {
  const { t } = useT();
  const status = applicationStatusInfo(a.status);
  const name = a.display_name ?? t("applicant.someone");
  return (
    <Card>
      <View style={styles.head}>
        <PosterAvatar userId={a.freelancer_id} name={name} size={44} />
        <View style={styles.flex}>
          <Text variant="bodyStrong">{name}</Text>
          <Text variant="caption" color="inkMuted">
            {a.rating_avg != null ? `★ ${a.rating_avg.toFixed(1)} · ` : t("applicant.noRatings")}
            {a.jobs_done === 1 ? t("applicant.oneGig") : t("profile.gigsDone", { count: a.jobs_done })}
          </Text>
        </View>
        <Badge label={status.label} tone={status.tone} />
      </View>
      {a.id_verified || a.police_cleared ? (
        <View style={styles.badges}>
          {a.id_verified ? <Badge label={t("job.idVerified")} tone="teal" /> : null}
          {a.police_cleared ? <Badge label={t("applicant.policeVerified")} tone="teal" /> : null}
        </View>
      ) : null}
      {a.note ? (
        <Text variant="caption" color="inkMuted">
          “{a.note}”
        </Text>
      ) : null}
      {a.status === "pending" ? (
        <View style={styles.badges}>
          {acceptAllowed ? (
            <Button title={t("applicant.accept")} variant="accent" loading={busy === "accept"} disabled={disabled} onPress={onAccept} />
          ) : null}
          <Button title={t("job.decline")} variant="ghost" loading={busy === "decline"} disabled={disabled} onPress={onDecline} />
        </View>
      ) : a.status === "accepted" || a.status === "unlocked" ? (
        <View style={styles.badges}>
          <Button title={t("job.openChat")} variant="secondary" onPress={onChat} />
          {noShow?.kind === "allowed" && onNoShow ? (
            <Button title={t("applicant.noShowButton")} variant="ghost" loading={noShowBusy} disabled={disabled} onPress={onNoShow} />
          ) : null}
        </View>
      ) : null}
      {noShow?.kind === "later" && (a.status === "accepted" || a.status === "unlocked") ? (
        <Text variant="caption" color="inkMuted">
          {t("applicant.noShowLater", { when: formatUtcToIst(noShow.at.toISOString()) })}
        </Text>
      ) : null}
      {onReport ? <TextLink title={t("job.reportBlock")} onPress={onReport} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  flex: { flex: 1 },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
});
