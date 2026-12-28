import React, { useState } from "react";
import { useMutation, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { type Href, useRouter } from "expo-router";
import { Alert, Pressable, RefreshControl, ScrollView, Share, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useEarnings, useMyPayments } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { CategoryIcon } from "../../src/components/CategoryIcon";
import { menuTints } from "../../src/components/MenuRow";
import { RefreshNote } from "../../src/components/RefreshNote";
import { useT } from "../../src/i18n";
import { formatRupeesFromPaise } from "../../src/lib/format";
import {
  dayOf,
  type EarnedGig,
  lineTitle,
  type MoneyLine,
  monthLabel,
  refundReason,
  shiftMonth,
  signed,
  statementText,
  stateName,
  thisMonth,
} from "../../src/lib/money";
import { usePullRefresh } from "../../src/lib/usePullRefresh";
import { useRoleMode } from "../../src/state/RoleContext";
import { colors, fonts, radii, shadows, spacing, touch } from "../../src/theme/tokens";
import { Badge, Button, Card, ErrorState, LoadingState, Segmented, Text, TextLink, TicketDivider } from "../../src/ui";
import { ArrowLeft, ArrowRight, BellRing, Download, Lock, RotateCcw, Wallet } from "../../src/ui/icons";

type Tab = "earnings" | "fees";

/** Profile → Money (redesign 6.6): one month of gig pay, and of what was paid to Gigssy. */
export default function MoneyScreen() {
  const { t } = useT();
  const router = useRouter();
  const { mode } = useRoleMode();
  const [tab, setTab] = useState<Tab>(mode === "client" ? "fees" : "earnings");
  const [month, setMonth] = useState(() => thisMonth());
  const earned = useEarnings(month);
  const paid = useMyPayments(month);
  const shown: UseQueryResult<unknown> = tab === "earnings" ? earned : paid;
  const pull = usePullRefresh(() => Promise.all([earned.refetch(), paid.refetch()]), earned.isRefetching || paid.isRefetching);

  // The two lists begin in different months; the arrows stop at the earlier one.
  const first = [earned.data?.first_month, paid.data?.first_month].filter((m) => m != null).sort()[0];

  async function share() {
    if (!earned.data || !paid.data) return;
    try {
      await Share.share({ title: t("money.statement", { month: monthLabel(month) }), message: statementText(earned.data, paid.data) });
    } catch (err) {
      Alert.alert(t("money.share"), friendlyMessage(err));
    }
  }

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} refreshControl={<RefreshControl {...pull} colors={[colors.teal]} />}>
      <Segmented<Tab>
        label={t("money.show")}
        options={[
          { code: "earnings", label: t("money.earnings") },
          { code: "fees", label: t("money.fees") },
        ]}
        value={tab}
        onChange={setTab}
      />
      <View style={styles.months}>
        <MonthButton Icon={ArrowLeft} label={t("money.prev")} disabled={!first || month <= first} onPress={() => setMonth(shiftMonth(month, -1))} />
        <Text variant="heading" accessibilityLiveRegion="polite" style={styles.monthName}>
          {monthLabel(month)}
        </Text>
        <MonthButton Icon={ArrowRight} label={t("money.next")} disabled={month >= thisMonth()} onPress={() => setMonth(shiftMonth(month, 1))} />
      </View>

      {shown.isPending ? (
        <LoadingState label={t("common.loading")} />
      ) : failedToLoad(shown) ? (
        <ErrorState message={friendlyMessage(shown.error)} onRetry={() => void shown.refetch()} retrying={shown.isFetching} />
      ) : (
        <>
          {tab === "earnings" ? <RefreshNote query={earned} /> : <RefreshNote query={paid} />}
          {tab === "earnings" && earned.data ? (
            <>
              <Card>
                <Text variant="money" style={styles.total}>
                  {formatRupeesFromPaise(earned.data.earned_paise)}
                </Text>
                <TicketDivider bleed={spacing.md} />
                <View style={styles.sums}>
                  <Sum paise={earned.data.received_paise} label={t("money.received")} color="tealInk" />
                  <Sum paise={earned.data.to_collect_paise} label={t("money.toCollect")} color="amberInk" />
                  <Sum paise={paid.data?.fees_paise} label={t("money.feesPaid")} color="ink" />
                </View>
                <TextLink title={t("perf.graph")} color="amberInk" onPress={() => router.push("/performance" as Href)} />
              </Card>
              {earned.data.to_collect_before_paise > 0 ? (
                <View style={styles.before}>
                  <Text variant="caption" color="amberInk">
                    {t("money.before", { amount: formatRupeesFromPaise(earned.data.to_collect_before_paise) })}
                  </Text>
                  <TextLink title={t("money.seeBefore")} color="amberInk" onPress={() => setMonth(shiftMonth(month, -1))} />
                </View>
              ) : null}
              {earned.data.items.length > 0 ? (
                <View style={styles.list}>
                  {earned.data.items.map((g, i) => (
                    <GigRow key={g.application_id} gig={g} first={i === 0} />
                  ))}
                </View>
              ) : (
                <Nothing title={t("money.noGigs")} body={t("money.noGigsBody")} />
              )}
              <Text variant="caption" color="inkMuted">
                {t("money.direct")}
              </Text>
            </>
          ) : null}
          {tab === "fees" && paid.data ? (
            <>
              <Card>
                <Text variant="money" style={styles.total}>
                  {formatRupeesFromPaise(paid.data.fees_paise)}
                </Text>
                <Text variant="caption" color="inkMuted">
                  {t("money.feesNote")}
                </Text>
              </Card>
              {paid.data.items.length > 0 ? (
                <View style={styles.list}>
                  {paid.data.items.map((l, i) => (
                    <FeeRow key={l.refund_id ?? l.payment_id} line={l} first={i === 0} />
                  ))}
                </View>
              ) : (
                <Nothing title={t("money.noFees")} body={t("money.noFeesBody")} />
              )}
            </>
          ) : null}
          {earned.data && paid.data && earned.data.items.length + paid.data.items.length > 0 ? (
            <Button
              title={t("money.share")}
              variant="secondary"
              block
              icon={<Download color={colors.ink} size={18} />}
              onPress={() => void share()}
            />
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

function MonthButton({ Icon, label, disabled, onPress }: { Icon: typeof ArrowLeft; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.arrow, disabled && styles.arrowOff, pressed && styles.pressed]}
    >
      <Icon color={disabled ? colors.inkFaint : colors.ink} size={20} />
    </Pressable>
  );
}

/** Without a number yet (the other list didn't load) it says so with a dash, never ₹0. */
function Sum({ paise, label, color }: { paise: number | undefined; label: string; color: "tealInk" | "amberInk" | "ink" }) {
  const value = paise == null ? "–" : formatRupeesFromPaise(paise);
  return (
    <View accessible accessibilityLabel={`${value} ${label}`} style={styles.flex}>
      <Text variant="money" color={color}>
        {value}
      </Text>
      <Text variant="caption" color="inkMuted">
        {label}
      </Text>
    </View>
  );
}

function Nothing({ title, body }: { title: string; body: string }) {
  return (
    <View style={styles.nothing}>
      <Text variant="bodyStrong" style={styles.center}>
        {title}
      </Text>
      <Text variant="caption" color="inkMuted" style={styles.center}>
        {body}
      </Text>
    </View>
  );
}

function GigRow({ gig, first }: { gig: EarnedGig; first: boolean }) {
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  const mark = useMutation({
    mutationFn: (received: boolean) => {
      const to = { path: { application_id: gig.application_id } };
      return received
        ? api.put("/v1/me/earnings/{application_id}/received", to)
        : api.delete("/v1/me/earnings/{application_id}/received", to);
    },
    // Waited for, so the row doesn't flip back between the answer and the fresh list.
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.earnings }),
    onError: (err) => Alert.alert(t("money.markFailed"), friendlyMessage(err)),
  });
  const received = gig.received_at != null;
  const amount = formatRupeesFromPaise(gig.pay_paise);
  const state = t(received ? "money.stateReceived" : "money.stateToCollect");
  const under = [dayOf(gig.completed_at), gig.client_name].filter(Boolean).join(" · ");
  const action = t(received ? "money.unmark" : "money.mark");
  return (
    <View style={!first && styles.line}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${gig.title}, ${amount}, ${state}, ${under}`}
        onPress={() => router.push(`/jobs/${gig.job_id}`)}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        <CategoryIcon code={gig.category} />
        <Words title={gig.title} under={under} />
        <View style={styles.right}>
          <Text variant="money" color="tealInk">
            {amount}
          </Text>
          <Badge label={state} tone={received ? "teal" : "amber"} />
        </View>
      </Pressable>
      <View style={styles.action}>
        <TextLink
          title={action}
          accessibilityLabel={`${action}: ${gig.title}`}
          color={received ? "inkMuted" : "tealInk"}
          disabled={mark.isPending}
          onPress={() => mark.mutate(!received)}
        />
      </View>
    </View>
  );
}

const FEE_ICON: Record<string, typeof Lock> = { boost: BellRing, subscription: Wallet };

function FeeRow({ line, first }: { line: MoneyLine; first: boolean }) {
  const router = useRouter();
  const Icon = line.refund_id ? RotateCcw : (FEE_ICON[line.kind] ?? Lock);
  const tint = line.refund_id ? menuTints.teal : menuTints.grey;
  const title = lineTitle(line);
  const under = line.refund_id ? `${dayOf(line.at)} · ${refundReason(line.reason)}` : dayOf(line.at);
  const state = stateName(line.status);
  return (
    <View style={!first && styles.line}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${signed(line)}, ${state}, ${under}`}
        onPress={() => router.push(`/money/${line.payment_id}` as Href)}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        <View style={[styles.icon, { backgroundColor: tint.bg }]}>
          <Icon color={tint.fg} size={18} />
        </View>
        <Words title={title} under={under} />
        <View style={styles.right}>
          <Text variant="money" color={line.refund_id ? "tealInk" : "ink"}>
            {signed(line)}
          </Text>
          {line.refund_id ? (
            <Badge label={state} tone={line.status === "refunded" ? "teal" : "amber"} />
          ) : null}
        </View>
      </Pressable>
    </View>
  );
}

function Words({ title, under }: { title: string; under: string }) {
  return (
    <View style={styles.flex}>
      <Text variant="bodyStrong" numberOfLines={2}>
        {title}
      </Text>
      <Text variant="caption" color="inkMuted">
        {under}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  flex: { flex: 1 },
  center: { textAlign: "center" },
  months: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  monthName: { flex: 1, textAlign: "center" },
  arrow: {
    width: touch.minHeight,
    height: touch.minHeight,
    borderRadius: radii.button,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.card,
  },
  arrowOff: { backgroundColor: colors.track, elevation: 0, shadowOpacity: 0 },
  total: { fontSize: 34, lineHeight: 42, fontFamily: fonts.mono },
  sums: { flexDirection: "row", gap: spacing.sm },
  before: { paddingTop: spacing.sm + 4, paddingHorizontal: spacing.md, borderRadius: radii.button, backgroundColor: colors.amberSoft },
  list: { backgroundColor: colors.surface, borderRadius: radii.card, overflow: "hidden" },
  line: { borderTopWidth: 1, borderTopColor: colors.track },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4, padding: spacing.md, minHeight: 64 },
  pressed: { backgroundColor: colors.surfaceMuted },
  right: { alignItems: "flex-end", gap: spacing.xs, maxWidth: "45%" },
  icon: { width: 32, height: 32, borderRadius: radii.sm + 2, alignItems: "center", justifyContent: "center" },
  action: { paddingLeft: spacing.md + 32 + spacing.sm + 4, paddingRight: spacing.md, marginTop: -spacing.sm, alignItems: "flex-start" },
  nothing: { alignItems: "center", gap: spacing.xs, paddingVertical: spacing.lg },
});
