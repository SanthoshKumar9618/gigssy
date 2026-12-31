import React, { useState } from "react";
import { type Href, useRouter } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { useDisputes, useMeta } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { CaseCard } from "../../src/components/CaseCard";
import { DangerBar } from "../../src/components/DangerBar";
import { menuTints } from "../../src/components/MenuRow";
import { SupportContact } from "../../src/components/SupportContact";
import { useT } from "../../src/i18n";
import { HELP_TOPICS, helpAnswers, type HelpTopic, searchHelp } from "../../src/lib/disputes";
import { colors, shadows, spacing } from "../../src/theme/tokens";
import { BottomBar, Button, Card, LoadingState, Screen, Text, TextField } from "../../src/ui";
import { IdCard, IndianRupee, Lock, ShieldCheck, TriangleAlert } from "../../src/ui/icons";

const TOPIC_LOOK: Record<HelpTopic, { Icon: typeof Lock; tint: keyof typeof menuTints }> = {
  pay: { Icon: IndianRupee, tint: "amber" },
  unlock: { Icon: Lock, tint: "teal" },
  safety: { Icon: ShieldCheck, tint: "coral" },
  account: { Icon: IdCard, tint: "violet" },
};

/** Profile → Help (redesign 6.2): short answers, the person's cases, and how to reach Gigssy. */
export default function HelpScreen() {
  const router = useRouter();
  const { t } = useT();
  const cases = useDisputes();
  const replyHours = useMeta().data?.support?.reply_hours;
  const [text, setText] = useState("");
  const [topic, setTopic] = useState<HelpTopic | null>(null);
  const looking = topic !== null || text.trim() !== "";
  const found = looking ? searchHelp(helpAnswers(), text, topic) : [];

  return (
    <View style={styles.page}>
      <Screen scroll edges={[]}>
        <TextField label={t("help.search")} value={text} onChangeText={setText} placeholder={t("help.searchHint")} returnKeyType="search" />
        <View style={styles.topics}>
          {HELP_TOPICS.map((id) => {
            const { Icon, tint } = TOPIC_LOOK[id];
            const on = topic === id;
            return (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityState={{ selected: on, expanded: on }}
                onPress={() => setTopic(on ? null : id)}
                style={[styles.topic, on && styles.topicOn]}
              >
                <View style={[styles.tile, { backgroundColor: menuTints[tint].bg }]}>
                  <Icon color={menuTints[tint].fg} size={19} />
                </View>
                <Text variant="bodyStrong">{t(`help.${id}`)}</Text>
              </Pressable>
            );
          })}
        </View>

        {looking && found.length === 0 ? (
          <Text variant="body" color="inkMuted" role="status">
            {t("help.nothing")}
          </Text>
        ) : null}
        {found.map((x) => (
          <Card key={x.id}>
            <Text variant="bodyStrong">{x.q}</Text>
            <Text variant="body" color="inkMuted">
              {x.a}
            </Text>
          </Card>
        ))}

        <Text variant="label" color="inkMuted" accessibilityRole="header">
          {t("help.yourCases")}
        </Text>
        {cases.isPending ? (
          <LoadingState label={t("common.loading")} />
        ) : failedToLoad(cases) ? (
          <Card>
            <Text variant="caption" color="coralInk" role="alert">
              {friendlyMessage(cases.error)}
            </Text>
            <Button title={t("common.tryAgain")} variant="secondary" loading={cases.isFetching} onPress={() => void cases.refetch()} />
          </Card>
        ) : cases.data.length === 0 ? (
          <Text variant="body" color="inkMuted">
            {t("help.noCases")}
          </Text>
        ) : (
          cases.data.map((d) => (
            <CaseCard key={d.dispute_id} dispute={d} onPress={() => router.push(`/help/${d.dispute_id}` as Href)} />
          ))
        )}
        {replyHours ? (
          <Text variant="caption" color="inkMuted">
            {t("case.replyWithin", { hours: replyHours })}
          </Text>
        ) : null}

        <SupportContact />
        <DangerBar />
      </Screen>
      <BottomBar>
        <Button
          title={t("help.report")}
          variant="accent"
          block
          iconAfter={<TriangleAlert color={colors.onPrimary} size={18} />}
          onPress={() => router.push("/help/new" as Href)}
        />
        <Button title={t("help.ask")} variant="secondary" block onPress={() => router.push("/help/account" as Href)} />
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  topics: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm + 2 },
  topic: {
    flexGrow: 1,
    flexBasis: "45%",
    gap: spacing.sm,
    padding: 14,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: "transparent",
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  topicOn: { borderColor: colors.amber },
  tile: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center" },
});
