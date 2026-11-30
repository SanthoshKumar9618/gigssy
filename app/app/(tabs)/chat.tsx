import React from "react";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors, radii, spacing } from "../../src/theme/tokens";

export default function ChatListScreen() {
  const router = useRouter();
  const sampleConversationId = "0194b1a0-6001-7000-8000-000000000001";

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Job Conversations</Text>
      <Text style={styles.subtitle}>
        Opens automatically when an applicant is accepted. Phone numbers mask until unlock.
      </Text>
      <Pressable
        style={styles.card}
        onPress={() => router.push(`/chat/${sampleConversationId}`)}
      >
        <Text style={styles.name}>Rohan S • Event registration desk</Text>
        <Text style={styles.preview}>Tap to open realtime WebSocket thread</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.md, gap: spacing.md, backgroundColor: colors.paper },
  title: { fontSize: 22, fontWeight: "700", color: colors.ink },
  subtitle: { fontSize: 13, color: colors.inkMuted },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: 4,
  },
  name: { fontSize: 15, fontWeight: "700", color: colors.ink },
  preview: { fontSize: 13, color: colors.inkMuted },
});
