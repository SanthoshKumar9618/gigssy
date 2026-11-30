import React, { useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { LocationBlock } from "../../src/components/LocationBlock";
import { colors, radii, spacing } from "../../src/theme/tokens";

export default function UnlockScreen() {
  const { applicationId } = useLocalSearchParams<{ applicationId: string }>();
  const [status, setStatus] = useState<"awaiting_payment" | "polling" | "unlocked">(
    "awaiting_payment"
  );

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Unlock Client Contact</Text>
      <Text style={styles.subtitle}>
        Application {applicationId?.slice(0, 8)} • Unlocked only after signed Razorpay webhook
        commits.
      </Text>

      <LocationBlock
        unlocked={status === "unlocked"}
        areaLabel="Indiranagar"
        exactAddress="100 Feet Rd, HAL 2nd Stage, Indiranagar, Bengaluru 560038"
        lat={12.9784}
        lng={77.6408}
      />

      {status === "awaiting_payment" ? (
        <Pressable style={styles.btn} onPress={() => setStatus("polling")}>
          <Text style={styles.btnText}>Pay ₹29 via Razorpay</Text>
        </Pressable>
      ) : status === "polling" ? (
        <Pressable style={styles.pollBtn} onPress={() => setStatus("unlocked")}>
          <Text style={styles.pollText}>Verifying webhook (polling /v1/unlocks)...</Text>
        </Pressable>
      ) : (
        <Text style={styles.unlocked}>Contact unlocked! Phone &amp; exact address revealed.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.md, gap: spacing.md, backgroundColor: colors.paper },
  title: { fontSize: 22, fontWeight: "700", color: colors.ink },
  subtitle: { fontSize: 13, color: colors.inkMuted },
  btn: {
    backgroundColor: colors.ink,
    padding: spacing.md,
    borderRadius: radii.sm,
    alignItems: "center",
  },
  btnText: { color: colors.paper, fontWeight: "700" },
  pollBtn: {
    backgroundColor: colors.amberSoft,
    padding: spacing.md,
    borderRadius: radii.sm,
    alignItems: "center",
  },
  pollText: { color: colors.ink, fontWeight: "600" },
  unlocked: { color: colors.teal, fontWeight: "700", fontSize: 14 },
});
