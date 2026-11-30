import React from "react";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRoleMode } from "../../src/state/RoleContext";
import { colors, radii, spacing } from "../../src/theme/tokens";

export default function ProfileScreen() {
  const router = useRouter();
  const { mode, toggleMode } = useRoleMode();

  return (
    <View style={styles.container}>
      <Text style={styles.title}>My Profile</Text>
      <View style={styles.card}>
        <Text style={styles.label}>Active Mode</Text>
        <Text style={styles.modeValue}>
          {mode === "freelancer" ? "Find Work (Freelancer)" : "Need Help (Client)"}
        </Text>
        <Pressable style={styles.btn} onPress={toggleMode}>
          <Text style={styles.btnText}>
            Switch to {mode === "freelancer" ? "Need Help" : "Find Work"}
          </Text>
        </Pressable>
      </View>

      <Pressable style={styles.rowBtn} onPress={() => router.push("/(auth)/kyc")}>
        <Text style={styles.rowText}>KYC &amp; Police Verification</Text>
      </Pressable>
      <Pressable style={styles.rowBtn} onPress={() => router.push("/inbox")}>
        <Text style={styles.rowText}>Notifications Inbox</Text>
      </Pressable>
      <Pressable style={styles.rowBtn} onPress={() => router.push("/(auth)/login")}>
        <Text style={styles.rowText}>Sign in / Switch Phone</Text>
      </Pressable>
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
  label: { fontSize: 12, color: colors.inkMuted, textTransform: "uppercase" },
  modeValue: { fontSize: 17, fontWeight: "700", color: colors.teal },
  btn: {
    backgroundColor: colors.ink,
    padding: spacing.sm,
    borderRadius: radii.sm,
    alignItems: "center",
  },
  btnText: { color: colors.paper, fontWeight: "600" },
  rowBtn: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
    padding: spacing.md,
  },
  rowText: { fontSize: 15, fontWeight: "600", color: colors.ink },
});
