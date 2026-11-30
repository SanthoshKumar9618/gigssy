import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { colors, radii, spacing } from "../../src/theme/tokens";

export default function PostJobScreen() {
  const [title, setTitle] = useState("");
  const [areaLabel, setAreaLabel] = useState("Indiranagar");
  const [payRupees, setPayRupees] = useState("600");
  const [slots, setSlots] = useState("1");
  const [feedback, setFeedback] = useState("");

  function submitDraft() {
    setFeedback(`Job ticket "${title || "Untitled"}" queued (${slots} slot(s), ₹${payRupees}).`);
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ gap: spacing.md }}>
      <Text style={styles.title}>Post a Same-Day Job</Text>
      <Text style={styles.subtitle}>
        Requires verified KYC. Exact address stays encrypted until you accept and freelancer unlocks.
      </Text>

      <TextInput
        style={styles.input}
        value={title}
        onChangeText={setTitle}
        placeholder="Job title (e.g. Event staff for 4 hours)"
      />
      <TextInput
        style={styles.input}
        value={areaLabel}
        onChangeText={setAreaLabel}
        placeholder="Public neighbourhood (e.g. Indiranagar)"
      />
      <View style={styles.row}>
        <TextInput
          style={[styles.input, { flex: 1 }]}
          value={payRupees}
          onChangeText={setPayRupees}
          keyboardType="number-pad"
          placeholder="Pay (₹)"
        />
        <TextInput
          style={[styles.input, { flex: 1 }]}
          value={slots}
          onChangeText={setSlots}
          keyboardType="number-pad"
          placeholder="Slots (1..20)"
        />
      </View>

      <Pressable style={styles.btn} onPress={submitDraft}>
        <Text style={styles.btnText}>Publish Job Ticket</Text>
      </Pressable>
      {feedback ? <Text style={styles.feedback}>{feedback}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.md, backgroundColor: colors.paper },
  title: { fontSize: 22, fontWeight: "700", color: colors.ink },
  subtitle: { fontSize: 13, color: colors.inkMuted },
  row: { flexDirection: "row", gap: spacing.sm },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    padding: spacing.md,
  },
  btn: {
    backgroundColor: colors.ink,
    padding: spacing.md,
    borderRadius: radii.sm,
    alignItems: "center",
  },
  btnText: { color: colors.paper, fontWeight: "700" },
  feedback: { fontSize: 13, color: colors.teal },
});
