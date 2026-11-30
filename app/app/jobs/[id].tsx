import React, { useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ApiError, apiFetch } from "../../src/api/client";
import { LocationBlock } from "../../src/components/LocationBlock";
import { colors, radii, spacing } from "../../src/theme/tokens";

export default function JobDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [message, setMessage] = useState("");

  async function apply() {
    try {
      await apiFetch(`/v1/jobs/${id}/applications`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setMessage("Application submitted! Client notified.");
    } catch (err) {
      if (err instanceof ApiError && err.code === "KYC_REQUIRED") {
        router.push("/(auth)/kyc");
        return;
      }
      setMessage(err instanceof Error ? err.message : "Could not apply");
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Job Ticket {id?.slice(0, 8)}</Text>
      <LocationBlock unlocked={false} areaLabel="Indiranagar" />
      <Pressable style={styles.btn} onPress={() => void apply()}>
        <Text style={styles.btnText}>I&apos;m interested</Text>
      </Pressable>
      {message ? <Text style={styles.msg}>{message}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.md, gap: spacing.md, backgroundColor: colors.paper },
  title: { fontSize: 20, fontWeight: "700", color: colors.ink },
  btn: {
    backgroundColor: colors.teal,
    padding: spacing.md,
    borderRadius: radii.sm,
    alignItems: "center",
  },
  btnText: { color: "#FFFFFF", fontWeight: "700" },
  msg: { fontSize: 13, color: colors.inkMuted },
});
