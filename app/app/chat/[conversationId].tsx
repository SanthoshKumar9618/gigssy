import React, { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, View } from "react-native";
import { friendlyMessage, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useConversations, useMe, useMessages } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import type { Schemas } from "../../src/api/types";
import {
  addPending,
  hasMaskedContact,
  markFailed,
  markSending,
  type PendingMessage,
  removePending,
  threadRows,
} from "../../src/lib/chatOutbox";
import { formatUtcToIst } from "../../src/lib/format";
import { reportHref } from "../../src/lib/safety";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { SendHorizontal } from "../../src/ui/icons";
import { useChatSocket } from "../../src/realtime/ChatSocketProvider";
import { colors, radii, shadows, spacing, touch } from "../../src/theme/tokens";
import { Button, Card, ErrorState, LoadingState, Screen, Text, TextField, TextLink } from "../../src/ui";
import { useT } from "../../src/i18n";

type Message = Schemas["MessageOut"];

export default function ChatThreadScreen() {
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  const me = useMe();
  const messages = useMessages(conversationId);
  const chats = useConversations();
  const chat = chats.data?.find((c) => c.conversation_id === conversationId);
  const { socket, state: socketState } = useChatSocket();
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<PendingMessage[]>([]);

  // Mark as read whenever new messages arrive while the thread is open.
  const newest = messages.data?.[0]?.message_id;
  useEffect(() => {
    if (!conversationId || !newest) return;
    api
      .post("/v1/conversations/{conversation_id}/read", { path: { conversation_id: conversationId } })
      .then(() => queryClient.invalidateQueries({ queryKey: queryKeys.conversations }))
      .catch(() => undefined);
  }, [conversationId, newest, queryClient]);

  const myId = me.data?.user_id;

  /** Sends (or re-sends) one message under its own client_msg_id; the server de-duplicates on it. */
  async function deliver(clientMsgId: string, body: string) {
    setPending((list) => markSending(list, clientMsgId));
    try {
      let msg: Message | null = null;
      try {
        // Live path: the server acks, and the message.new push puts it in the thread.
        const ack = await socket?.sendMessage(conversationId!, body, clientMsgId);
        if (ack) {
          msg = {
            message_id: String(ack.message_id),
            conversation_id: conversationId!,
            sender_id: myId ?? null,
            client_msg_id: clientMsgId,
            kind: "text",
            body,
            created_at: String(ack.created_at),
          } as Message;
        }
      } catch {
        msg = null; // socket down or no ack in time: REST below, same client_msg_id (no double post)
      }
      msg ??= await api.post("/v1/conversations/{conversation_id}/messages", {
        path: { conversation_id: conversationId! },
        body: { body, client_msg_id: clientMsgId },
      });
      const saved = msg;
      queryClient.setQueryData<Message[]>(queryKeys.messages(conversationId!), (old) =>
        old?.some((m) => m.message_id === saved.message_id) ? old : [saved, ...(old ?? [])],
      );
      setPending((list) => removePending(list, clientMsgId));
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations });
    } catch {
      setPending((list) => markFailed(list, clientMsgId));
    }
  }

  function send() {
    const body = draft.trim();
    if (!body) return;
    const id = makeIdempotencyKey();
    setPending((list) => addPending(list, id, body));
    setDraft(""); // the text lives on in the "sending" bubble; failed ones keep a Retry
    void deliver(id, body);
  }

  if (messages.isPending || me.isPending) return <LoadingState label={t("chat.loading")} />;
  // Without my own id every bubble would look like the other person's.
  if (failedToLoad(messages) || !me.data) {
    return (
      <ErrorState
        message={friendlyMessage(messages.error ?? me.error)}
        onRetry={() => {
          void messages.refetch();
          void me.refetch();
        }}
      />
    );
  }
  const rows = threadRows(messages.data, pending);
  const masked = hasMaskedContact(messages.data);
  const iAmWorker = chat?.my_role === "freelancer";

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={90}
    >
      <Screen>
        {chat ? (
          // U5: who you're talking to, with a way to the gig and to report.
          <View style={styles.header}>
            <PosterAvatar userId={chat.other_user_id} name={chat.other_name ?? t("chats.someone")} size={40} />
            <View style={styles.flex}>
              <Text variant="bodyStrong" numberOfLines={1}>
                {chat.other_name ?? t("chats.someone")}
              </Text>
              <Text variant="caption" color="inkMuted">
                {iAmWorker ? t("chats.client") : t("chat.worker")}
              </Text>
            </View>
            <Button title={t("chat.gig")} variant="secondary" onPress={() => router.push(`/jobs/${chat.job_id}`)} />
          </View>
        ) : null}
        {chat ? (
          <TextLink
            title={t("job.reportBlock")}
            onPress={() => router.push(reportHref(chat.other_user_id, chat.other_name, chat.job_id) as never)}
          />
        ) : null}
        {socketState !== "open" ? (
          <Text variant="caption" color="inkMuted">
            {socketState === "connecting" ? t("chat.connecting") : t("chat.polling")}
          </Text>
        ) : null}
        {masked ? (
          <Card>
            <Text variant="caption" color="inkMuted">
              {t("chat.masked")}
            </Text>
            {iAmWorker && chat?.application_id ? (
              <Button
                title={t("apps.unlockContact")}
                variant="secondary"
                block
                onPress={() => router.push(`/unlock/${chat.application_id}?jobId=${chat.job_id}`)}
              />
            ) : null}
          </Card>
        ) : null}
        <FlatList
          style={styles.flex}
          inverted
          data={rows}
          keyExtractor={(r) => r.key}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <Text variant="caption" color="inkMuted" style={styles.empty}>
              {t("chat.empty")}
            </Text>
          }
          renderItem={({ item }) => {
            if (item.type === "pending") {
              const p = item.message;
              return (
                <View style={[styles.bubble, styles.mine, p.status === "failed" && styles.failed]}>
                  <Text variant="body">{p.body}</Text>
                  {p.status === "sending" ? (
                    <Text variant="caption" color="inkMuted">
                      {t("chat.sending")}
                    </Text>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      style={styles.retry}
                      onPress={() => void deliver(p.client_msg_id, p.body)}
                    >
                      <Text variant="caption" color="coralInk">
                        {t("chat.failed")}
                      </Text>
                    </Pressable>
                  )}
                </View>
              );
            }
            const m = item.message;
            const system = m.sender_id == null || m.kind !== "text";
            const mine = m.sender_id === myId;
            return (
              <View style={[styles.bubble, system ? styles.system : mine ? styles.mine : styles.theirs]}>
                <Text variant="body" color={system ? "inkMuted" : "ink"}>
                  {m.body}
                </Text>
                <Text variant="caption" color="inkMuted">
                  {formatUtcToIst(m.created_at)}
                  {mine ? t("chat.sent") : ""}
                </Text>
              </View>
            );
          }}
        />
        <View style={styles.composer}>
          <View style={styles.flex}>
            <TextField
              label={t("chat.message")}
              value={draft}
              onChangeText={setDraft}
              placeholder={t("chat.placeholder")}
              maxLength={2000}
              onSubmitEditing={send}
              returnKeyType="send"
            />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("chat.send")}
            accessibilityState={{ disabled: !draft.trim() }}
            disabled={!draft.trim()}
            onPress={send}
            style={[styles.send, !draft.trim() ? styles.sendOff : null]}
          >
            <SendHorizontal color={colors.navy} size={22} />
          </Pressable>
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { gap: spacing.sm, paddingVertical: spacing.sm, flexGrow: 1 },
  empty: { textAlign: "center", transform: [{ scaleY: -1 }] }, // the list is inverted
  bubble: { padding: spacing.md, borderRadius: radii.card - 4, maxWidth: "85%", gap: 2 },
  system: { alignSelf: "center", backgroundColor: colors.surfaceMuted },
  mine: { alignSelf: "flex-end", backgroundColor: colors.tealSoft, borderBottomRightRadius: 4 },
  retry: { minHeight: touch.minHeight, justifyContent: "center" },
  failed: { borderWidth: 1.5, borderColor: colors.coralInk }, // a state, so it keeps an outline
  theirs: { alignSelf: "flex-start", backgroundColor: colors.surface, borderBottomLeftRadius: 4, ...shadows.card },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.sm + 2,
    borderRadius: radii.card,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  send: {
    width: 52,
    height: 52,
    borderRadius: radii.pill,
    backgroundColor: colors.amber,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.accent,
  },
  sendOff: { opacity: 0.45 },
});
