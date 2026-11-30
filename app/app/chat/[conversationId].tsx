import React, { useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { colors, radii, spacing } from "../../src/theme/tokens";

export default function ChatThreadScreen() {
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<string[]>([
    "System: Match accepted. Chat is open.",
  ]);

  function send() {
    const trimmed = draft.trim();
    if (!trimmed) return;
    setMessages((prev) => [...prev, trimmed]);
    setDraft("");
  }

  return (
    <View style={styles.container}>
      <Text style={styles.header}>Conversation {conversationId?.slice(0, 8)}</Text>
      <View style={styles.list}>
        {messages.map((m, idx) => (
          <View key={idx} style={styles.bubble}>
            <Text>{m}</Text>
          </View>
        ))}
      </View>
      <View style={styles.composer}>
        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={setDraft}
          placeholder="Message..."
        />
        <Pressable style={styles.sendBtn} onPress={send}>
          <Text style={styles.sendText}>Send</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.md, gap: spacing.sm, backgroundColor: colors.paper },
  header: { fontSize: 13, color: colors.inkMuted },
  list: { flex: 1, gap: spacing.sm },
  bubble: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    padding: spacing.md,
    borderRadius: radii.md,
  },
  composer: { flexDirection: "row", gap: spacing.sm },
  input: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    padding: spacing.sm,
  },
  sendBtn: {
    backgroundColor: colors.teal,
    paddingHorizontal: spacing.md,
    justifyContent: "center",
    borderRadius: radii.sm,
  },
  sendText: { color: "#FFFFFF", fontWeight: "700" },
});
