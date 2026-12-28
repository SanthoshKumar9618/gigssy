import React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type Href, useRouter } from "expo-router";
import { Alert, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useDrafts } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { CategoryIcon } from "../../src/components/CategoryIcon";
import { useT } from "../../src/i18n";
import type { Draft } from "../../src/lib/drafts";
import { shortWhen } from "../../src/lib/notifications";
import { POST_STEPS } from "../../src/lib/postJob";
import { colors, radii, spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, EmptyState, ErrorState, Screen, SkeletonList, Text } from "../../src/ui";
import { Trash2 } from "../../src/ui/icons";

/** My gigs → Drafts (redesign 6.4): forms saved half way. Only their owner sees them. */
export default function DraftsScreen() {
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  const drafts = useDrafts();
  const remove = useMutation({
    mutationFn: (id: string) => api.delete("/v1/me/job-drafts/{draft_id}", { path: { draft_id: id } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.drafts }),
    onError: (err) => Alert.alert(t("drafts.deleteFailed"), friendlyMessage(err)),
  });

  if (drafts.isPending) return <SkeletonList label={t("common.loading")} />;
  if (failedToLoad(drafts)) {
    return <ErrorState message={friendlyMessage(drafts.error)} onRetry={() => void drafts.refetch()} retrying={drafts.isFetching} />;
  }
  if (drafts.data.length === 0) {
    return (
      <EmptyState
        title={t("drafts.emptyTitle")}
        message={t("drafts.emptyBody")}
        actionTitle={t("posts.new")}
        onAction={() => router.push("/jobs/new")}
      />
    );
  }

  const nameOf = (d: Draft) => d.form.title?.trim() || t("drafts.untitled");
  const ask = (d: Draft) =>
    Alert.alert(t("drafts.deleteTitle"), nameOf(d), [
      { text: t("drafts.keep"), style: "cancel" },
      { text: t("drafts.delete"), style: "destructive", onPress: () => remove.mutate(d.draft_id) },
    ]);

  return (
    <Screen scroll edges={[]}>
      {drafts.data.map((d) => {
        const done = Math.floor((d.step / POST_STEPS) * 100);
        return (
          <Card key={d.draft_id}>
            <View style={styles.head}>
              <CategoryIcon code={d.form.category_code ?? "other"} />
              <View style={styles.flex}>
                <Text variant="bodyStrong">{nameOf(d)}</Text>
                <Text variant="caption" color="inkMuted">
                  {t("drafts.saved", { when: shortWhen(d.updated_at), n: d.step, total: POST_STEPS })}
                </Text>
              </View>
              <Badge label={t("drafts.badge")} />
            </View>
            <View style={styles.progress}>
              <View style={styles.track}>
                <View style={[styles.done, { width: `${done}%` }]} />
              </View>
              <Text variant="caption" color="inkMuted">
                {t("drafts.done", { n: done })}
              </Text>
            </View>
            <View style={styles.buttons}>
              <Button
                title={t("drafts.delete")}
                accessibilityLabel={`${t("drafts.delete")}: ${nameOf(d)}`}
                variant="danger"
                style={styles.half}
                icon={<Trash2 color={colors.coralInk} size={16} />}
                loading={remove.isPending && remove.variables === d.draft_id}
                disabled={remove.isPending}
                onPress={() => ask(d)}
              />
              <Button
                title={t("drafts.continue")}
                accessibilityLabel={`${t("drafts.continue")}: ${nameOf(d)}`}
                variant="accent"
                style={styles.half}
                onPress={() => router.push(`/jobs/new?draft=${d.draft_id}` as Href)}
              />
            </View>
          </Card>
        );
      })}
      <Text variant="caption" color="inkMuted">
        {t("drafts.note")}
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4 },
  progress: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  track: { flex: 1, height: 6, borderRadius: radii.pill, backgroundColor: colors.track, overflow: "hidden" },
  done: { height: 6, borderRadius: radii.pill, backgroundColor: colors.amberDeep },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  half: { flexGrow: 1, flexBasis: 120 },
});
