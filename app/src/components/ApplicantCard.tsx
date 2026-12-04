import React from "react";
import { StyleSheet, View } from "react-native";
import type { Schemas } from "../api/types";
import { applicationStatusInfo } from "../lib/applicants";
import { spacing } from "../theme/tokens";
import { Badge, Button, Card, Text } from "../ui";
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
}

/** One person who applied to the client's gig: photo, badges, note and the decision buttons. */
export function ApplicantCard({ applicant: a, acceptAllowed, busy, disabled, onAccept, onDecline, onChat }: Props) {
  const status = applicationStatusInfo(a.status);
  const name = a.display_name ?? "Applicant";
  return (
    <Card>
      <View style={styles.head}>
        <PosterAvatar userId={a.freelancer_id} name={name} size={44} />
        <View style={styles.flex}>
          <Text variant="bodyStrong">{name}</Text>
          <Text variant="caption" color="inkMuted">
            {a.rating_avg != null ? `★ ${a.rating_avg.toFixed(1)} · ` : "No ratings yet · "}
            {a.jobs_done === 1 ? "1 gig done" : `${a.jobs_done} gigs done`}
          </Text>
        </View>
        <Badge label={status.label} tone={status.tone} />
      </View>
      {a.id_verified || a.police_cleared ? (
        <View style={styles.badges}>
          {a.id_verified ? <Badge label="ID verified" tone="teal" /> : null}
          {a.police_cleared ? <Badge label="Police verified" tone="teal" /> : null}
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
            <Button title="Accept" variant="accent" loading={busy === "accept"} disabled={disabled} onPress={onAccept} />
          ) : null}
          <Button title="Decline" variant="ghost" loading={busy === "decline"} disabled={disabled} onPress={onDecline} />
        </View>
      ) : a.status === "accepted" || a.status === "unlocked" ? (
        <Button title="Open chat" variant="secondary" onPress={onChat} />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  flex: { flex: 1 },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
});
