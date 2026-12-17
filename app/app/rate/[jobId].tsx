import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useApplicants, useJob, usePendingRatings } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { COMMENT_MAX, ratingErrorMessage, ratingProblem, rateeName, starLabel } from "../../src/lib/finishGig";
import { colors, spacing, touch } from "../../src/theme/tokens";
import { Star } from "../../src/ui/icons";
import { Button, Card, EmptyState, ErrorState, LoadingState, Screen, Text, TextField } from "../../src/ui";
import { useT } from "../../src/i18n";

/**
 * "Rate your gig" (F4.1, BR-16): opened from the inbox's rate_gig item or the gig page.
 * One card per person I can still rate; the server decides who (other side only, once,
 * within 72 h of completion), this screen only shows its answer.
 */
export default function RateGigScreen() {
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const router = useRouter();
  const { t } = useT();
  const job = useJob(jobId);
  const pending = usePendingRatings(jobId, true);
  const applicants = useApplicants(jobId, !!job.data?.is_mine);
  const [rated, setRated] = useState<string[]>([]);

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
  const left = pending.data.ratee_ids.filter((r) => !rated.includes(r));

  if (left.length === 0) {
    return (
      <Screen>
        <EmptyState
          title={rated.length ? t("rate.thanks") : t("rate.nothing")}
          message={
            rated.length
              ? t("rate.helps")
              : j.status !== "completed"
                ? t("rate.notYet")
                : t("rate.allDone")
          }
        />
        <Button title={t("rate.backToGig")} variant="secondary" block onPress={() => router.replace(`/jobs/${j.job_id}`)} />
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <Text variant="title">{t("rate.title", { title: j.title })}</Text>
      <Text variant="caption" color="inkMuted">
        {t("rate.beFair")}
      </Text>
      {left.map((rateeId) => (
        <RateCard
          key={rateeId}
          jobId={j.job_id}
          rateeId={rateeId}
          name={rateeName(rateeId, j, applicants.data)}
          onDone={() => setRated((r) => [...r, rateeId])}
        />
      ))}
    </Screen>
  );
}

function RateCard({ jobId, rateeId, name, onDone }: { jobId: string; rateeId: string; name: string; onDone: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: () =>
      api.post("/v1/jobs/{job_id}/ratings", {
        path: { job_id: jobId },
        body: { ratee_id: rateeId, stars, comment: comment.trim() || null },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.pendingRatings(jobId) });
      onDone();
    },
    onError: (err) => {
      const e = ratingErrorMessage(err);
      setMessage(e.text);
      if (e.done) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.pendingRatings(jobId) });
        onDone();
      }
    },
  });

  function submit() {
    const problem = ratingProblem(stars, comment);
    setMessage(problem);
    if (!problem) send.mutate();
  }

  return (
    <Card>
      {/* U5: the person first, big and centred, then big stars. */}
      <View style={styles.head}>
        <PosterAvatar userId={rateeId} name={name} size={64} />
        <Text variant="heading">{t("rate.rateName", { name })}</Text>
      </View>
      <View style={styles.stars} accessibilityRole="radiogroup" accessibilityLabel={t("rate.starsFor", { name })}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            accessibilityRole="radio"
            accessibilityLabel={n === 1 ? t("rate.oneStar") : t("rate.nStars", { n })}
            accessibilityState={{ checked: stars === n }}
            onPress={() => setStars(n)}
            style={styles.star}
          >
            {/* Filled or outline, not only a colour, shows which are picked. */}
            <Star
              size={36}
              color={n <= stars ? colors.star : colors.borderStrong}
              fill={n <= stars ? colors.star : "transparent"}
              strokeWidth={1.75}
            />
          </Pressable>
        ))}
      </View>
      <Text variant="bodyStrong" color={stars ? "amberInk" : "inkMuted"} style={styles.starLabel}>
        {starLabel(stars)}
      </Text>
      <TextField
        label={t("rate.comment")}
        value={comment}
        onChangeText={setComment}
        maxLength={COMMENT_MAX}
        multiline
        placeholder={t("rate.commentPlaceholder")}
      />
      {message ? (
        <Text variant="caption" color="coralInk" role="alert">
          {message}
        </Text>
      ) : null}
      <Button title={t("rate.send")} variant="accent" block loading={send.isPending} onPress={submit} />
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { alignItems: "center", gap: spacing.sm },
  stars: { flexDirection: "row", justifyContent: "center", alignItems: "center" },
  starLabel: { textAlign: "center" },
  star: { width: touch.minHeight, height: touch.minHeight, alignItems: "center", justifyContent: "center" },
});
