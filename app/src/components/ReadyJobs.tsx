import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { Category } from "../api/queries";
import { type StringKey, useT } from "../i18n";
import { hasDetail, type ReadyJob } from "../lib/readyJobs";
import { colors, fonts, spacing, touch } from "../theme/tokens";
import { Card, Chip, Text, TextLink } from "../ui";
import { ChevronRight, SquarePen } from "../ui/icons";
import { CategoryIcon } from "./CategoryIcon";

/** Post a gig, step 1: the parts that save typing. The rules are in src/lib/readyJobs.ts. */

/** The picked category in one row; the tiles come back with "Change". */
export function CategoryRow({ category, onChange }: { category: Category; onChange: () => void }) {
  const { t } = useT();
  return (
    <Card style={styles.category}>
      <CategoryIcon code={category.code} size="md" />
      <Text variant="bodyStrong" style={styles.name}>
        {category.name}
      </Text>
      <TextLink title={t("ready.change")} onPress={onChange} />
    </Card>
  );
}

/** The ready-made jobs of a category, and "Write my own" as the last row. */
export function ReadyJobList({ jobs, onPick, onOwn, error }: { jobs: ReadyJob[]; onPick: (job: ReadyJob) => void; onOwn: () => void; error?: string }) {
  const { t } = useT();
  return (
    <View style={styles.block}>
      <Text variant="label" color="inkMuted">
        {t("ready.choose")}
      </Text>
      <Card style={styles.list}>
        {jobs.map((job) => (
          <Row key={job.id} title={t(job.title)} body={t(job.description)} onPress={() => onPick(job)} />
        ))}
        <Row title={t("ready.own")} last onPress={onOwn} />
      </Card>
      {error ? (
        <Text variant="caption" color="coralInk" role="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function Row({ title, body, last = false, onPress }: { title: string; body?: string; last?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={body}
      onPress={onPress}
      style={({ pressed }) => [styles.row, !last && styles.line, pressed && styles.pressed]}
    >
      <View style={styles.name}>
        <Text variant="bodyStrong">{title}</Text>
        {body ? (
          <Text variant="caption" color="inkMuted">
            {body}
          </Text>
        ) : null}
      </View>
      {last ? <SquarePen color={colors.inkMuted} size={18} /> : <ChevronRight color={colors.inkMuted} size={18} />}
    </Pressable>
  );
}

/** What the chosen job filled in, as workers will read it. */
export function FilledJob({ title, description, onEdit }: { title: string; description: string; onEdit: () => void }) {
  const { t } = useT();
  return (
    <Card style={styles.filled}>
      <View style={styles.filledHead}>
        <Text variant="bodyStrong" style={[styles.name, styles.bold]}>
          {title}
        </Text>
        <TextLink title={t("newJob.edit")} onPress={onEdit} />
      </View>
      <Text color="inkMuted">{description}</Text>
    </Card>
  );
}

/** Optional details. A chip is on only when its line is in the description. */
export function DetailChips({ groups, description, onToggle }: { groups: StringKey[][]; description: string; onToggle: (detail: string, group: string[]) => void }) {
  const { t } = useT();
  if (groups.length === 0) return null;
  return (
    <View style={styles.block}>
      <Text variant="label" color="inkMuted">
        {t("ready.details")}
      </Text>
      <View style={styles.chips}>
        {groups.flatMap((keys) => {
          const group = keys.map((k) => t(k));
          return group.map((detail) => (
            <Chip key={detail} asWritten label={detail} selected={hasDetail(description, detail)} onPress={() => onToggle(detail, group)} />
          ));
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: spacing.sm },
  category: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4, paddingVertical: spacing.xs + 2 },
  name: { flex: 1 },
  bold: { fontFamily: fonts.sansBold },
  list: { paddingVertical: spacing.xs, gap: 0 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: touch.minHeight, paddingVertical: spacing.sm },
  line: { borderBottomWidth: 1, borderBottomColor: colors.border },
  pressed: { opacity: 0.6 },
  filled: { paddingTop: spacing.xs, gap: 0 },
  filledHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
