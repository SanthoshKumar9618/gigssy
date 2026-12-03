import React, { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { FlatList, KeyboardAvoidingView, Platform, StyleSheet, View } from "react-native";
import { friendlyMessage, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useMe, useMessages } from "../../src/api/queries";
import type { Schemas } from "../../src/api/types";
import { formatUtcToIst } from "../../src/lib/format";
import { colors, radii, spacing } from "../../src/theme/tokens";
import { Button, ErrorState, LoadingState, Screen, Text, TextField } from "../../src/ui";

type Message = Schemas["MessageOut"];

export default function ChatThreadScreen() {
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const queryClient = useQueryClient();
  const me = useMe();
  const messages = useMessages(conversationId);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Mark as read whenever new messages arrive while the thread is open.
  const newest = messages.data?.[0]?.message_id;
  useEffect(() => {
    if (!conversationId || !newest) return;
    api
      .post("/v1/conversations/{conversation_id}/read", { path: { conversation_id: conversationId } })
      .then(() => queryClient.invalidateQueries({ queryKey: queryKeys.conversations }))
      .catch(() => undefined);
  }, [conversationId, newest, queryClient]);

  const send = useMutation({
    // client_msg_id makes a retried send land once (the server de-duplicates on it).
    mutationFn: (body: string) =>
      api.post("/v1/conversations/{conversation_id}/messages", {
        path: { conversation_id: conversationId! },
        body: { body, client_msg_id: makeIdempotencyKey() },
      }),
    onSuccess: (msg) => {
      queryClient.setQueryData<Message[]>(queryKeys.messages(conversationId!), (old) =>
        old?.some((m) => m.message_id === msg.message_id) ? old : [msg, ...(old ?? [])]
      );
      setDraft("");
      setError(null);
    },
    onError: (err) => setError(friendlyMessage(err)),
  });

  if (messages.isPending || me.isPending) return <LoadingState label="Loading chat…" />;
  if (messages.isError) {
    return <ErrorState message={friendlyMessage(messages.error)} onRetry={() => void messages.refetch()} />;
  }
  const myId = me.data?.user_id;

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={90}
    >
      <Screen>
        <FlatList
          style={styles.flex}
          inverted
          data={messages.data}
          keyExtractor={(m) => m.message_id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => {
            const system = item.sender_id == null || item.kind !== "text";
            const mine = item.sender_id === myId;
            return (
              <View style={[styles.bubble, system ? styles.system : mine ? styles.mine : styles.theirs]}>
                <Text variant="body" color={system ? "inkMuted" : "ink"}>
                  {item.body}
                </Text>
                <Text variant="caption" color="inkFaint">
                  {formatUtcToIst(item.created_at)}
                </Text>
              </View>
            );
          }}
        />
        {error ? (
          <Text variant="caption" color="coralInk">
            {error}
          </Text>
        ) : null}
        <View style={styles.composer}>
          <View style={styles.flex}>
            <TextField
              label="Message"
              value={draft}
              onChangeText={setDraft}
              placeholder="Type a message"
              maxLength={2000}
              onSubmitEditing={() => draft.trim() && send.mutate(draft.trim())}
              returnKeyType="send"
            />
          </View>
          <Button
            title="Send"
            variant="accent"
            disabled={!draft.trim()}
            loading={send.isPending}
            onPress={() => send.mutate(draft.trim())}
          />
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { gap: spacing.sm, paddingVertical: spacing.sm },
  bubble: { padding: spacing.md, borderRadius: radii.md, maxWidth: "85%", gap: 2 },
  system: { alignSelf: "center", backgroundColor: colors.border },
  mine: { alignSelf: "flex-end", backgroundColor: colors.tealSoft },
  theirs: { alignSelf: "flex-start", backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
});
