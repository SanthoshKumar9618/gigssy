import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Share, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useReferral } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { formatUtcToIst } from "../src/lib/format";
import { CODE_LENGTH, codeProblem, displayCode, shareMessage, tidyCode } from "../src/lib/referral";
import { spacing } from "../src/theme/tokens";
import { Badge, Button, Card, ErrorState, LoadingState, Screen, Text, TextField } from "../src/ui";
import { useT } from "../src/i18n";

type Referral = NonNullable<ReturnType<typeof useReferral>["data"]>;

/**
 * Profile → Invite friends (F5.5). My code to share, how many people it brought, my free
 * unlocks, and (for a new account) a box to enter a friend's code. A free unlock is earned
 * when the invited person finishes their first gig; then both of you get one.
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
      {planDays(r) > 0 ? <PlanDaysCard r={r} /> : null}
      {planDays(r) === 0 || r.credits_available > 0 ? <CreditsCard r={r} /> : null}
      {r.can_enter_code ? <EnterCodeCard until={r.enter_code_until} /> : null}
      {r.referred_by_code ? (
        <Text variant="caption" color="inkMuted">
          {planDays(r) > 0
            ? t("invite.usedCodePlan", { code: displayCode(r.referred_by_code), days: planDays(r) })
            : t("invite.usedCode", { code: displayCode(r.referred_by_code) })}
        </Text>
      ) : null}
    </Screen>
  );
}

/** Worker plan on: a referral gives each person this many plan days (else 0: a free unlock). */
const planDays = (r: Referral) => (r.reward === "plan_days" ? r.reward_days : 0);

function PlanDaysCard({ r }: { r: Referral }) {
  const { t } = useT();
  return (
    <Card>
      <View style={styles.row}>
        <Text variant="heading" style={styles.flex}>
          {t("invite.planDays")}
        </Text>
        <Badge label={String(r.plan_days_earned)} tone={r.plan_days_earned > 0 ? "teal" : undefined} />
      </View>
      <Text variant="caption" color="inkMuted">
        {r.plan_days_earned > 0 ? t("invite.planDaysAdded") : t("invite.planDaysNone", { days: planDays(r) })}
      </Text>
      <Text variant="caption" color="inkMuted">
        {t("invite.statsPlan", { invited: r.invited, qualified: r.qualified })}
      </Text>
    </Card>
  );
}

function MyCodeCard({ r }: { r: Referral }) {
  const { t } = useT();
  return (
    <Card>
      <Text variant="label" color="inkMuted">
        {t("invite.yourCode")}
      </Text>
      <Text variant="title" accessibilityLabel={r.code.split("").join(" ")} selectable>
        {displayCode(r.code)}
      </Text>
      <Text variant="caption" color="inkMuted">
        {planDays(r) > 0 ? t("invite.howPlan", { days: planDays(r) }) : t("invite.how")}
      </Text>
      <Button
        title={t("invite.share")}
        variant="accent"
        block
        onPress={() => void Share.share({ message: shareMessage(r.code, planDays(r)) })}
      />
    </Card>
  );
}

function CreditsCard({ r }: { r: Referral }) {
  const { t } = useT();
  return (
    <Card>
      <View style={styles.row}>
        <Text variant="heading" style={styles.flex}>
          {t("invite.freeUnlocks")}
        </Text>
        <Badge label={String(r.credits_available)} tone={r.credits_available > 0 ? "teal" : undefined} />
      </View>
      <Text variant="caption" color="inkMuted">
        {r.credits_available > 0 ? t("invite.useOnUnlock") : t("invite.noneYet")}
      </Text>
      <Text variant="caption" color="inkMuted">
        {t("invite.stats", { invited: r.invited, qualified: r.qualified, used: r.credits_used })}
      </Text>
    </Card>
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
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  flex: { flex: 1 },
});
