import React from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, Screen, Text } from "../../src/ui";
import { useT } from "../../src/i18n";
import { heldUntil } from "../../src/lib/invites";

/** Shown once after "Publish gig" succeeds. Back is disabled so a second tap can't re-post. */
export default function GigPostedScreen() {
  const router = useRouter();
  const { t } = useT();
  const { id, title, publicFrom } = useLocalSearchParams<{ id: string; title?: string; publicFrom?: string }>();

  return (
    <Screen>
      <Card>
        <View style={styles.badge}>
          <Badge label={t("jobStatus.open")} tone="teal" />
        </View>
        <Text variant="heading">{t("posted.live")}</Text>
        {title ? <Text variant="bodyStrong">{title}</Text> : null}
        <Text variant="body" color="inkMuted">
          {publicFrom ? t("inv.posted", { time: heldUntil(publicFrom) }) : t("posted.body")}
        </Text>
      </Card>
      <Button title={t("posted.view")} variant="accent" block onPress={() => router.replace(`/jobs/${id}`)} />
      <Text variant="caption" color="inkMuted">
        {t("posted.tip")}
      </Text>
      <Button title={t("posted.back")} variant="secondary" block onPress={() => router.replace("/(tabs)/post")} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  badge: { flexDirection: "row", marginBottom: spacing.sm },
});
