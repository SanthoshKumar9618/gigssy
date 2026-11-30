import React from "react";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors, radii, spacing } from "../../src/theme/tokens";

const MY_APPS = [
  {
    applicationId: "0194b1a0-5001-7000-8000-000000000001",
    jobTitle: "Event registration desk (Indiranagar)",
    status: "accepted" as const,
    unlockPaise: 2900,
  },
];

export default function ApplicationsScreen() {
  const router = useRouter();

  return (
    <View style={styles.container}>
      <Text style={styles.title}>My Applications</Text>
      {MY_APPS.map((app) => (
        <View key={app.applicationId} style={styles.card}>
          <Text style={styles.jobTitle}>{app.jobTitle}</Text>
          <Text style={styles.status}>Status: {app.status.toUpperCase()}</Text>
          {app.status === "accepted" ? (
            <Pressable
              style={styles.unlockBtn}
              onPress={() => router.push(`/unlock/${app.applicationId}`)}
            >
              <Text style={styles.unlockText}>
                Pay ₹{app.unlockPaise / 100} to Unlock Contact
              </Text>
            </Pressable>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.md, gap: spacing.md, backgroundColor: colors.paper },
  title: { fontSize: 22, fontWeight: "700", color: colors.ink },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  jobTitle: { fontSize: 16, fontWeight: "700", color: colors.ink },
  status: { fontSize: 13, color: colors.teal, fontWeight: "600" },
  unlockBtn: {
    backgroundColor: colors.amber,
    padding: spacing.sm,
    borderRadius: radii.sm,
    alignItems: "center",
  },
  unlockText: { color: colors.ink, fontWeight: "700" },
});
