import React, { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { friendlyMessage } from "../../src/api/client";
import { isApiError } from "../../src/api/errors";
import { api } from "../../src/api/instance";
import { usePresence } from "../../src/api/presence";
import { queryKeys, useConversations, useJob, useMe, useMessages } from "../../src/api/queries";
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
  withDays,
} from "../../src/lib/chatOutbox";
import { clock, formatStart } from "../../src/lib/format";
import { openLink } from "../../src/lib/links";
import { mapsUrl } from "../../src/lib/maps";
import { dayLabel } from "../../src/lib/notifications";
import { presenceText } from "../../src/lib/presence";
import { makeUuid } from "../../src/lib/uuid";
import { personHref, reportHref } from "../../src/lib/safety";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { PresenceLine } from "../../src/components/PresenceLine";
import { RoundButton } from "../../src/components/RoundButton";
import { MapIcon, SendHorizontal } from "../../src/ui/icons";
import { useChatSocket } from "../../src/realtime/ChatSocketProvider";
import { colors, fonts, radii, shadows, spacing, touch, type } from "../../src/theme/tokens";
import { Button, Card, ErrorState, HeroGradient, LoadingState, OfflineBanner, Sheet, Text } from "../../src/ui";
import { useT } from "../../src/i18n";

type Message = Schemas["MessageOut"];

export default function ChatThreadScreen() {
  const { conversationId, say } = useLocalSearchParams<{ conversationId: string; say?: string }>();
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  const me = useMe();
  const messages = useMessages(conversationId);
  const chats = useConversations();
  const chat = chats.data?.find((c) => c.conversation_id === conversationId);
  const seen = usePresence(chat && [chat.other_user_id]).get(chat?.other_user_id ?? "");
  // The gig's title, time and address. The chat works without them, so a failure stays silent.
  const job = useJob(chat?.job_id).data;
  const insets = useSafeAreaInsets();
  const [options, setOptions] = useState(false);
  const { socket, state: socketState } = useChatSocket();
  // A word from us, never the text itself: a link must not put words in somebody's mouth.
  const [draft, setDraft] = useState(() => (say === "late" ? t("gigday.lateText") : ""));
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
    } catch (err) {
      // A definite "no" (blocked, chat closed) says why; a lost connection only offers the retry.
      const reason = isApiError(err) && !err.transient ? friendlyMessage(err) : undefined;
      setPending((list) => markFailed(list, clientMsgId, reason));
    }
  }

  function send() {
    const body = draft.trim();
    if (!body) return;
    const id = makeUuid(); // the server parses it as a UUID and refuses anything else
    setPending((list) => addPending(list, id, body));
    setDraft(""); // the text lives on in the "sending" bubble; failed ones keep a Retry
    void deliver(id, body);
  }

  // Opened from a notification with nothing underneath: the chat list is the way out.
  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)/chat"));
  const iAmWorker = chat?.my_role === "freelancer";
  const name = chat?.other_name ?? t("chats.someone");
  const role = iAmWorker ? t("chats.client") : t("chat.worker");

  function leaveTo(href: string) {
    setOptions(false);
    router.push(href as never);
  }

  const header = (
    <HeroGradient straight style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
      <View style={styles.who}>
        <RoundButton onPress={goBack} />
        {chat ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[t("person.open", { name }), seen && presenceText(seen)].filter(Boolean).join(", ")}
              onPress={() => router.push(personHref(chat.other_user_id, chat.job_id) as never)}
              style={({ pressed }) => [styles.person, pressed && styles.pressed]}
            >
              <PosterAvatar userId={chat.other_user_id} name={name} size={42} />
              <View style={styles.flex}>
                <Text variant="bodyStrong" accessibilityRole="header" numberOfLines={1} style={styles.name}>
                  {name}
                </Text>
                <PresenceLine presence={seen} />
                <Text variant="caption" color="inkMuted" numberOfLines={2}>
                  {job ? `${role} · ${job.title} · ${formatStart(job.starts_at)}` : role}
                </Text>
              </View>
            </Pressable>
            <RoundButton kind="more" onPress={() => setOptions(true)} />
          </>
        ) : (
          <Text variant="title" style={styles.flex}>
            {t("hdr.chat")}
          </Text>
        )}
      </View>
      {/* Only what the server sends: no address before the worker may see it. */}
      {iAmWorker && job?.address && job.lat != null && job.lng != null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t("loc.openMaps")}: ${job.address}`}
          onPress={() => openLink(mapsUrl(job.lat!, job.lng!, Platform.OS))}
          style={({ pressed }) => [styles.place, pressed && styles.pressed]}
        >
          <View style={styles.placeIcon}>
            <MapIcon color={colors.tealInk} size={16} />
          </View>
          <Text variant="caption" numberOfLines={2} style={styles.flex}>
            {job.address}
          </Text>
          <Text variant="caption" color="tealInk" style={styles.name}>
            {t("loc.openMaps")}
          </Text>
        </Pressable>
      ) : null}
    </HeroGradient>
  );

  // Without my own id every bubble would look like the other person's.
  const failed = failedToLoad(messages) || !me.data;
  if (messages.isPending || me.isPending || failed) {
    return (
      <View style={styles.page}>
        {header}
        {messages.isPending || me.isPending ? (
          <LoadingState label={t("chat.loading")} />
        ) : (
          <ErrorState
            message={friendlyMessage(messages.error ?? me.error)}
            onRetry={() => {
              void messages.refetch();
              void me.refetch();
            }}
          />
        )}
      </View>
    );
  }
  const rows = withDays(threadRows(messages.data ?? [], pending));
  const masked = hasMaskedContact(messages.data ?? []);

  return (
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      {header}
      <OfflineBanner />
      {socketState !== "open" || masked ? (
        <View style={styles.notes}>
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
        </View>
      ) : null}
      <FlatList
        style={styles.flex}
        inverted
        data={rows}
        keyExtractor={(r) => r.key}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Text variant="caption" color="inkMuted" style={styles.empty}>
            {t("chat.empty")}
          </Text>
        }
        renderItem={({ item }) => {
          if (item.type === "day") {
            return (
              <View style={styles.pill}>
                <Text variant="caption" color="inkMuted">
                  {dayLabel(item.at)}
                </Text>
              </View>
            );
          }
          if (item.type === "pending") {
            const p = item.message;
            return (
              <View style={[styles.message, styles.right]}>
                <View style={[styles.bubble, styles.mine, p.status === "failed" && styles.failed]}>
                  <Text variant="body" color="onPrimary">
                    {p.body}
                  </Text>
                </View>
                {p.reason ? (
                  <Text variant="caption" color="coralInk" role="alert">
                    {p.reason}
                  </Text>
                ) : null}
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
          if (m.sender_id == null || m.kind !== "text") {
            return (
              <View style={styles.pill}>
                <Text variant="caption" color="inkMuted" style={styles.center}>
                  {`${m.body} · ${clock(new Date(m.created_at))}`}
                </Text>
              </View>
            );
          }
          const mine = m.sender_id === myId;
          return (
            <View style={[styles.message, mine ? styles.right : styles.left]}>
              <View style={[styles.bubble, mine ? styles.mine : styles.theirs]}>
                <Text variant="body" color={mine ? "onPrimary" : "ink"}>
                  {m.body}
                </Text>
              </View>
              <Text variant="caption" color="inkMuted">
                {clock(new Date(m.created_at))}
                {mine ? t("chat.sent") : ""}
              </Text>
            </View>
          );
        }}
      />
      <View style={[styles.composer, { marginBottom: Math.max(insets.bottom, spacing.sm) + spacing.sm }]}>
        <TextInput
          accessibilityLabel={t("chat.message")}
          value={draft}
          onChangeText={setDraft}
          placeholder={t("chat.placeholder")}
          placeholderTextColor={colors.inkMuted}
          maxFontSizeMultiplier={2}
          maxLength={2000}
          onSubmitEditing={send}
          returnKeyType="send"
          style={styles.input}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("chat.send")}
          accessibilityState={{ disabled: !draft.trim() }}
          disabled={!draft.trim()}
          onPress={send}
          style={[styles.send, !draft.trim() ? styles.sendOff : null]}
        >
          <SendHorizontal color={colors.onPrimary} size={20} />
        </Pressable>
      </View>
      {chat ? (
        <Sheet
          visible={options}
          onClose={() => setOptions(false)}
          footer={
            <>
              <Button title={t("chat.gig")} variant="secondary" block onPress={() => leaveTo(`/jobs/${chat.job_id}`)} />
              <Button
                title={t("job.reportBlock")}
                variant="danger"
                block
                onPress={() => leaveTo(reportHref(chat.other_user_id, chat.other_name, chat.job_id))}
              />
            </>
          }
        >
          <Text variant="heading">{t("chat.options")}</Text>
        </Sheet>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  center: { textAlign: "center" },
  name: { fontFamily: fonts.sansBold },
  pressed: { backgroundColor: colors.surfaceMuted },
  header: {
    gap: 14,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
    borderBottomLeftRadius: radii.xl,
    borderBottomRightRadius: radii.xl,
  },
  who: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4 },
  person: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm + 4 },
  place: {
    minHeight: touch.minHeight,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 2,
    paddingHorizontal: spacing.sm + 4,
    paddingVertical: spacing.sm + 2,
    borderRadius: 14,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  placeIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.tealSoft,
  },
  notes: { gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  list: { gap: spacing.sm + 4, padding: spacing.md, flexGrow: 1 },
  empty: { textAlign: "center", transform: [{ scaleY: -1 }] }, // the list is inverted
  pill: {
    alignSelf: "center",
    maxWidth: "90%",
    paddingHorizontal: spacing.sm + 4,
    paddingVertical: 3,
    borderRadius: 14,
    backgroundColor: colors.neutralSoft,
  },
  message: { maxWidth: "80%", gap: 3 },
  left: { alignSelf: "flex-start", alignItems: "flex-start" },
  right: { alignSelf: "flex-end", alignItems: "flex-end" },
  bubble: { paddingHorizontal: 15, paddingVertical: 11, borderRadius: 20 },
  mine: { backgroundColor: colors.amber, borderBottomRightRadius: 6 },
  theirs: { backgroundColor: colors.surface, borderBottomLeftRadius: 6, ...shadows.card },
  failed: { borderWidth: 2, borderColor: colors.coralInk }, // a state, so it keeps an outline
  retry: { minHeight: touch.minHeight, justifyContent: "center" },
  composer: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginHorizontal: spacing.sm + 4,
    paddingVertical: 6,
    paddingRight: 6,
    paddingLeft: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  input: { ...type.body, flex: 1, minHeight: touch.minHeight, paddingVertical: 0, color: colors.ink },
  send: {
    width: touch.minHeight,
    height: touch.minHeight,
    borderRadius: radii.pill,
    backgroundColor: colors.amber,
    alignItems: "center",
    justifyContent: "center",
  },
  sendOff: { opacity: 0.45 },
});
