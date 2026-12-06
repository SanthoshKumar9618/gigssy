import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useApplicants, useJob, usePendingRatings } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { PosterAvatar } from "../../src/components/PosterAvatar";
import { COMMENT_MAX, ratingErrorMessage, ratingProblem, rateeName, STAR_LABELS } from "../../src/lib/finishGig";
import { spacing, touch } from "../../src/theme/tokens";
import { Button, Card, EmptyState, ErrorState, LoadingState, Screen, Text, TextField } from "../../src/ui";

/**
 * "Rate your gig" (F4.1, BR-16): opened from the inbox's rate_gig item or the gig page.
 * One card per person I can still rate; the server decides who (other side only, once,
 * within 72 h of completion), this screen only shows its answer.
 */
export default function RateGigScreen() {
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const router = useRouter();
  const job = useJob(jobId);
  const pending = usePendingRatings(jobId, true);
  const applicants = useApplicants(jobId, !!job.data?.is_mine);
  const [rated, setRated] = useState<string[]>([]);

  if (job.isPending || pending.isPending) return <LoadingState label="Loading…" />;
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
          title={rated.length ? "Thanks for rating" : "Nothing to rate"}
          message={
            rated.length
              ? "Your rating helps the next person choose safely."
              : j.status !== "completed"
                ? "Ratings open once the client marks the gig done."
                : "You've rated everyone on this gig, or the 72-hour window has closed."
          }
        />
        <Button title="Back to the gig" variant="secondary" onPress={() => router.replace(`/jobs/${j.job_id}`)} />
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <Text variant="title">How was {j.title}?</Text>
      <Text variant="caption" color="inkMuted">
        Be fair and specific. Ratings can't be changed once sent.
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
      <View style={styles.head}>
        <PosterAvatar userId={rateeId} name={name} size={40} />
        <Text variant="bodyStrong">{name}</Text>
      </View>
      <View style={styles.stars} accessibilityRole="radiogroup" accessibilityLabel={`Stars for ${name}`}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            accessibilityRole="radio"
            accessibilityLabel={`${n} star${n > 1 ? "s" : ""}`}
            accessibilityState={{ checked: stars === n }}
            onPress={() => setStars(n)}
            style={styles.star}
          >
            {/* Filled or outline, not only a colour, shows which are picked. */}
            <Text variant="title" color={n <= stars ? "amberInk" : "inkFaint"}>
              {n <= stars ? "★" : "☆"}
            </Text>
          </Pressable>
        ))}
        <Text variant="caption" color="inkMuted">
          {STAR_LABELS[stars] ?? ""}
        </Text>
      </View>
      <TextField
        label="Comment (optional)"
        value={comment}
        onChangeText={setComment}
        maxLength={COMMENT_MAX}
        multiline
        placeholder="What went well, or what could be better?"
      />
      {message ? (
        <Text variant="caption" color="coralInk" role="alert">
          {message}
        </Text>
      ) : null}
      <Button title="Send rating" variant="accent" loading={send.isPending} onPress={submit} />
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  stars: { flexDirection: "row", flexWrap: "wrap", alignItems: "center" },
  star: { width: touch.minHeight, height: touch.minHeight, alignItems: "center", justifyContent: "center" },
});
