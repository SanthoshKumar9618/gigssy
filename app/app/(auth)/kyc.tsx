import React, { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { colors, radii, spacing } from "../../src/theme/tokens";

type IdType = "pan" | "driving_licence" | "voter_id" | "aadhaar";

export default function KycScreen() {
  const [idType, setIdType] = useState<IdType>("pan");
  const [last4, setLast4] = useState("");
  const [stateMsg, setStateMsg] = useState("Ready: upload front, back & live selfie.");

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Identity Verification (KYC)</Text>
      <Text style={styles.note}>
        We never store full Aadhaar numbers. Images compress to ≤1600 px and upload via short-lived
        signed URLs.
      </Text>

      <View style={styles.chipRow}>
        {(["pan", "driving_licence", "voter_id", "aadhaar"] as const).map((t) => (
          <Pressable
            key={t}
            style={[styles.chip, idType === t && styles.chipActive]}
            onPress={() => setIdType(t)}
          >
            <Text style={[styles.chipText, idType === t && styles.chipTextActive]}>{t}</Text>
          </Pressable>
        ))}
      </View>

      <TextInput
        style={styles.input}
        value={last4}
        onChangeText={setLast4}
        maxLength={4}
        autoCapitalize="characters"
        placeholder="Last 4 characters (e.g. AB12)"
      />

      <Pressable
        style={styles.btn}
        onPress={() => setStateMsg(`Submitted ${idType} (****${last4}) -> status: in_review`)}
      >
        <Text style={styles.btnText}>Upload Docs &amp; Submit KYC</Text>
      </Pressable>

      <Text style={styles.status}>{stateMsg}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.lg, gap: spacing.md, backgroundColor: colors.paper },
  title: { fontSize: 22, fontWeight: "700", color: colors.ink },
  note: { fontSize: 13, color: colors.inkMuted },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 12, fontWeight: "600", color: colors.ink },
  chipTextActive: { color: colors.paper },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    padding: spacing.md,
  },
  btn: {
    backgroundColor: colors.teal,
    padding: spacing.md,
    borderRadius: radii.sm,
    alignItems: "center",
  },
  btnText: { color: "#FFFFFF", fontWeight: "700" },
  status: { fontSize: 13, color: colors.teal },
});
