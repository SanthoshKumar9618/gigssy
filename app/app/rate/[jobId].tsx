import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useApplicants, useJob, usePendingRatings } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { COMMENT_MAX, RATING_WINDOW_HOURS, ratingErrorMessage, ratingProblem, rateeName, starLabel } from "../../src/lib/finishGig";
import { colors, spacing } from "../../src/theme/tokens";
import { SendHorizontal, Star } from "../../src/ui/icons";
import { BottomBar, Button, Card, Chip, EmptyState, ErrorState, LoadingState, Screen, Text, TextField } from "../../src/ui";
import { useT } from "../../src/i18n";

type Draft = { stars: number; comment: string };
const EMPTY: Draft = { stars: 0, comment: "" };

/**
 * "Rate your gig" (F4.1, BR-16): opened from the inbox's rate_gig item or the gig page.
 * The server decides who I can still rate (other side only, once, within 72 h of completion),
 * this screen only shows its answer. Redesign step 4.8: one person at a time; with a team, the
 * names on top choose who, and what was filled in for someone stays while looking at another.
 */
export default function RateGigScreen() {
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const router = useRouter();
  const { t } = useT();
  const job = useJob(jobId);
  const pending = usePendingRatings(jobId, true);
  const applicants = useApplicants(jobId, !!job.data?.is_mine);
  const [settled, setSettled] = useState<string[]>([]); // rated, or refused for good by the server
  const [notice, setNotice] = useState<{ text: string; sent: boolean } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [sending, setSending] = useState(false);

  if (job.isPending || pending.isPending) return <LoadingState label={t("common.loading")} />;
  if (failedToLoad(job) || failedToLoad(pending)) {
    const err = job.error ?? pending.error;
    return (
      <ErrorState
        message={friendlyMessage(err)}
        onRetry={() => {
          void job.refetch();
          void pending.refetch();
        }}
      />
    );
  }

  const j = job.data;
  const left = pending.data.ratee_ids.filter((r) => !settled.includes(r));

  if (left.length === 0) {
    return (
      <Screen>
        <EmptyState
          title={notice?.sent ? t("rate.thanks") : t("rate.nothing")}
          message={
            notice
              ? notice.sent
                ? t("rate.helps")
                : notice.text
              : j.status !== "completed"
                ? t("rate.notYet")
                : t("rate.allDone")
          }
        />
        <Button title={t("rate.backToGig")} variant="secondary" block onPress={() => router.replace(`/jobs/${j.job_id}`)} />
      </Screen>
    );
  }

  const rateeId = picked && left.includes(picked) ? picked : left[0];
  const nameOf = (id: string) => rateeName(id, j, applicants.data);

  return (
    <RateForm
      key={rateeId}
      jobId={j.job_id}
      title={j.title}
      rateeId={rateeId}
      name={nameOf(rateeId)}
      isClient={rateeId === j.client_id && !!j.client_name}
      draft={drafts[rateeId] ?? EMPTY}
      onDraft={(d) => setDrafts((all) => ({ ...all, [rateeId]: d }))}
      onSending={setSending}
      onDone={(done) => {
        setNotice(done);
        setSettled((ids) => [...ids, rateeId]);
      }}
    >
      {notice ? (
        <Text variant="bodyStrong" color={notice.sent ? "tealInk" : "coralInk"} role="status" style={styles.center}>
          {notice.text}
        </Text>
      ) : null}
      {left.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.people}>
          {left.map((id) => (
            <Chip key={id} label={nameOf(id)} selected={id === rateeId} onPress={() => !sending && setPicked(id)} />
          ))}
        </ScrollView>
      ) : null}
    </RateForm>
  );
}

interface RateFormProps {
  jobId: string;
  title: string;
  rateeId: string;
  name: string;
  /** The client, with a known name: the line says so. */
  isClient: boolean;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  onSending: (sending: boolean) => void;
  onDone: (notice: { text: string; sent: boolean }) => void;
  /** Above the person: the last result, and who else can be rated. */
  children: React.ReactNode;
}

function RateForm({ jobId, title, rateeId, name, isClient, draft, onDraft, onSending, onDone, children }: RateFormProps) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { stars, comment } = draft;
  const [message, setMessage] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: () =>
      api.post("/v1/jobs/{job_id}/ratings", {
        path: { job_id: jobId },
        body: { ratee_id: rateeId, stars, comment: comment.trim() || null },
      }),
    onMutate: () => onSending(true),
    onSettled: () => onSending(false),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.pendingRatings(jobId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.favourites }); // 5 stars add, fewer remove
      onDone({ text: t("rate.thanks"), sent: true });
    },
    onError: (err) => {
      const e = ratingErrorMessage(err);
      setMessage(e.text);
      if (e.done) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.pendingRatings(jobId) });
        onDone({ text: e.text, sent: false });
      }
    },
  });

  function submit() {
    const problem = ratingProblem(stars, comment);
    setMessage(problem);
    if (!problem) send.mutate();
  }

  return (
    <View style={styles.page}>
      <Screen scroll edges={[]}>
        {children}
        <View style={styles.head}>
          <PosterAvatar userId={rateeId} name={name} size={76} />
          <Text variant="title" style={styles.title}>
            {t("rate.title", { title })}
          </Text>
          <Text variant="body" color="inkMuted" style={styles.center}>
            {t(isClient ? "rate.rateClient" : "rate.rateName", { name })}
          </Text>
        </View>
        <Card style={styles.starCard}>
          <View style={styles.stars} accessibilityRole="radiogroup" accessibilityLabel={t("rate.starsFor", { name })}>
            {[1, 2, 3, 4, 5].map((n) => (
              <Pressable
                key={n}
                accessibilityRole="radio"
                accessibilityLabel={n === 1 ? t("rate.oneStar") : t("rate.nStars", { n })}
                accessibilityState={{ checked: stars === n }}
                disabled={send.isPending}
                onPress={() => {
                  setMessage(null);
                  onDraft({ stars: n, comment });
                }}
                style={styles.star}
              >
                {/* Filled or outline, not only a colour, shows which are picked. */}
                <Star
                  size={44}
                  color={n <= stars ? colors.star : colors.borderStrong}
                  fill={n <= stars ? colors.star : "transparent"}
                  strokeWidth={1.5}
                />
              </Pressable>
            ))}
          </View>
          {/* Sent without stars: this line turns red and is read out, instead of saying it twice. */}
          <Text
            variant="bodyStrong"
            color={stars ? "amberInk" : message ? "coralInk" : "inkMuted"}
            role={!stars && message ? "alert" : undefined}
            style={styles.center}
          >
            {stars ? `${stars === 1 ? t("rate.oneStar") : t("rate.nStars", { n: stars })} · ${starLabel(stars)}` : t("rate.pickStars")}
          </Text>
        </Card>
        <TextField
          label={t("rate.comment")}
          value={comment}
          onChangeText={(text) => onDraft({ stars, comment: text })}
          editable={!send.isPending}
          maxLength={COMMENT_MAX}
          multiline
          placeholder={t("rate.commentPlaceholder")}
          style={styles.comment}
        />
        <Text variant="caption" color="inkMuted">
          {t("rate.beFair", { hours: RATING_WINDOW_HOURS })}
        </Text>
      </Screen>
      <BottomBar>
        {message && stars ? (
          <Text variant="caption" color="coralInk" role="alert">
            {message}
          </Text>
        ) : null}
        <Button
          title={t("rate.send")}
          block
          loading={send.isPending}
          iconAfter={<SendHorizontal color={colors.onPrimary} size={18} />}
          onPress={submit}
        />
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  center: { textAlign: "center" },
  people: { gap: spacing.sm },
  head: { alignItems: "center", gap: spacing.sm + 2 },
  title: { textAlign: "center", fontSize: 24, lineHeight: 30 },
  starCard: { padding: spacing.sm + 2, gap: spacing.xs },
  stars: { flexDirection: "row", justifyContent: "center" },
  // 56 wide where it fits; a narrow phone shares the row.
  star: { flex: 1, maxWidth: 56, height: 56, alignItems: "center", justifyContent: "center" },
  comment: { minHeight: 96, paddingTop: spacing.sm + 4, textAlignVertical: "top" },
});
