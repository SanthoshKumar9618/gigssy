import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors, radii, spacing } from "../src/theme/tokens";

export default function InboxScreen() {
  const items = [
    {
      id: "1",
      title: "Application accepted",
      body: "Pay ₹29 to unlock the client's phone number and exact address.",
    },
  ];

  return (
    <View style={styles.container}>
      <Text style={styles.subtitle}>
        In-app inbox is the source of truth even when FCM/APNs push is delayed.
      </Text>
      {items.map((item) => (
        <View key={item.id} style={styles.card}>
          <Text style={styles.title}>{item.title}</Text>
          <Text style={styles.body}>{item.body}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.md, gap: spacing.md, backgroundColor: colors.paper },
  subtitle: { fontSize: 13, color: colors.inkMuted },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: 4,
  },
  title: { fontSize: 15, fontWeight: "700", color: colors.ink },
  body: { fontSize: 13, color: colors.inkMuted },
});
