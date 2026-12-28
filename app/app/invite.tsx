import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { StyleSheet, View } from "react-native";
import { shareText } from "../src/lib/links";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useReferral } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { formatUtcToIst } from "../src/lib/format";
import { CODE_LENGTH, codeProblem, displayCode, shareMessage, tidyCode } from "../src/lib/referral";
import { StatTile } from "../src/components/StatTile";
import { colors, radii, spacing } from "../src/theme/tokens";
import { Gift, SendHorizontal } from "../src/ui/icons";
import { Button, Card, ErrorState, HeroGradient, LoadingState, Screen, Text, TextField, TicketDivider } from "../src/ui";
import { useT } from "../src/i18n";

type Referral = NonNullable<ReturnType<typeof useReferral>["data"]>;

/**
 * Profile → Invite friends (F5.5). My code to share, how many people it brought, the plan days
 * it earned, and (for a new account) a box to enter a friend's code. Both people get the days
 * when the new person's ID is approved.
 */
export default function InviteScreen() {
  const { t } = useT();
  const referral = useReferral();
  if (referral.isPending) return <LoadingState label={t("common.loading")} />;
  if (failedToLoad(referral)) {
    return (
      <ErrorState message={friendlyMessage(referral.error)} onRetry={() => void referral.refetch()} retrying={referral.isFetching} />
    );
  }
  const r = referral.data;
  return (
    <Screen scroll>
      <MyCodeCard r={r} />
      <Rewards r={r} />
      {r.can_enter_code ? <EnterCodeCard until={r.enter_code_until} /> : null}
      {r.referred_by_code ? (
        <Text variant="caption" color="inkMuted">
          {t("invite.usedCode", { code: displayCode(r.referred_by_code), days: r.reward_days })}
        </Text>
      ) : null}
    </Screen>
  );
}

/** The code on a ticket, with the button to share it. */
function MyCodeCard({ r }: { r: Referral }) {
  const { t } = useT();
  return (
    <Card style={styles.ticket}>
      <HeroGradient straight style={styles.top}>
        <View style={styles.gift}>
          <Gift color={colors.amberInk} size={26} />
        </View>
        <Text variant="label" color="inkMuted">
          {t("invite.yourCode")}
        </Text>
        <Text variant="money" accessibilityLabel={r.code.split("").join(" ")} selectable style={styles.code}>
          {displayCode(r.code)}
        </Text>
      </HeroGradient>
      <TicketDivider />
      <View style={styles.bottom}>
        <Text variant="body" style={styles.center}>
          {t("invite.how", { days: r.reward_days })}
        </Text>
        <Button
          title={t("invite.share")}
          variant="accent"
          block
          iconAfter={<SendHorizontal color={colors.onPrimary} size={18} />}
          onPress={() => shareText(shareMessage(r.code, r.reward_days))}
        />
      </View>
    </Card>
  );
}

/** What the code brought so far. */
function Rewards({ r }: { r: Referral }) {
  const { t } = useT();
  return (
    <>
      <View style={styles.row}>
        <StatTile value={String(r.invited)} label={t("invite.joined")} />
        <StatTile value={String(r.qualified)} label={t("invite.approved")} />
        <StatTile value={String(r.plan_days_earned)} label={t("invite.daysEarned")} />
      </View>
      <Text variant="caption" color="inkMuted">
        {`${r.plan_days_earned > 0 ? t("invite.daysAdded") : t("invite.noneYet", { days: r.reward_days })} ${t("invite.limit")}`}
      </Text>
    </>
  );
}

function EnterCodeCard({ until }: { until: string | null }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const enter = useMutation({
    mutationFn: () => api.post("/v1/me/referral", { body: { code: tidyCode(code) } }),
    onSuccess: (data) => queryClient.setQueryData(queryKeys.referral, data),
    onError: (err) => setProblem(friendlyMessage(err)),
  });

  function submit() {
    const p = codeProblem(code);
    setProblem(p);
    if (!p) enter.mutate();
  }

  return (
    <Card>
      <Text variant="heading">{t("invite.haveCode")}</Text>
      <Text variant="caption" color="inkMuted">
        {until ? t("invite.enterBefore", { when: formatUtcToIst(until) }) : t("invite.enterSoon")}
      </Text>
      <TextField
        label={t("invite.friendCode")}
        value={code}
        onChangeText={(v) => {
          setCode(v);
          setProblem(null);
        }}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={CODE_LENGTH + 4}
        error={problem}
        placeholder="ABCD 2345"
      />
      <Button title={t("invite.apply")} variant="secondary" block loading={enter.isPending} onPress={submit} />
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: spacing.sm },
  center: { textAlign: "center" },
  ticket: { padding: 0, gap: 0 },
  top: {
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.lg,
    borderTopLeftRadius: radii.card,
    borderTopRightRadius: radii.card,
  },
  gift: {
    width: 52,
    height: 52,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
  },
  code: { fontSize: 30, lineHeight: 38, letterSpacing: 3 },
  bottom: { gap: spacing.md, padding: spacing.md + 2 },
});
