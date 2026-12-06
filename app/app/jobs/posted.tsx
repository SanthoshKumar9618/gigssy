import React from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, Screen, Text } from "../../src/ui";

/** Shown once after "Publish gig" succeeds. Back is disabled so a second tap can't re-post. */
export default function GigPostedScreen() {
  const router = useRouter();
  const { id, title } = useLocalSearchParams<{ id: string; title?: string }>();

  return (
    <Screen>
      <Card>
        <View style={styles.badge}>
          <Badge label="Open" tone="teal" />
        </View>
        <Text variant="heading">Your gig is live</Text>
        {title ? <Text variant="bodyStrong">{title}</Text> : null}
        <Text variant="body" color="inkMuted">
          People nearby who have job alerts on are notified. You will see who is interested on
          the gig page and in My posts.
        </Text>
      </Card>
      <Button title="View gig" variant="accent" block onPress={() => router.replace(`/jobs/${id}`)} />
      <Text variant="caption" color="inkMuted">
        Tip: on the gig page you can add a 360° photo of the entrance so the worker finds the right gate.
      </Text>
      <Button title="Back to My posts" variant="secondary" block onPress={() => router.replace("/(tabs)/post")} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  badge: { flexDirection: "row", marginBottom: spacing.sm },
});
