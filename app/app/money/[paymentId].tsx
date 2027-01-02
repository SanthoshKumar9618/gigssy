import React from "react";
import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { Alert, Share, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../../src/api/client";
import { useMyPayment } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { RefreshNote } from "../../src/components/RefreshNote";
import { menuTints } from "../../src/components/MenuRow";
import { useT } from "../../src/i18n";
import { paymentHeadline, paymentRows, receiptText, stateName } from "../../src/lib/money";
import { canSavePdf, saveReceiptPdf } from "../../src/lib/receiptPdf";
import { colors, spacing } from "../../src/theme/tokens";
import { Badge, Button, Card, ErrorState, LoadingState, Screen, Text, TextLink, TicketDivider } from "../../src/ui";
import { Download, RotateCcw, Share2, Wallet } from "../../src/ui/icons";

/** One payment to Gigssy with its refund, if any (redesign 6.6). */
export default function PaymentScreen() {
  const { paymentId } = useLocalSearchParams<{ paymentId: string }>();
  const router = useRouter();
  const { t } = useT();
  const payment = useMyPayment(paymentId);

  if (payment.isPending) return <LoadingState label={t("common.loading")} />;
  if (failedToLoad(payment)) {
    return <ErrorState message={friendlyMessage(payment.error)} onRetry={() => void payment.refetch()} retrying={payment.isFetching} />;
  }
  const p = payment.data;
  const head = paymentHeadline(p);
  const back = head.status !== "paid";
  const tint = back ? menuTints.teal : menuTints.grey;
  const Icon = back ? RotateCcw : Wallet;

  async function share() {
    try {
      await Share.share({ title: t("money.receipt"), message: receiptText(p) });
    } catch (err) {
      Alert.alert(t("money.receipt"), friendlyMessage(err));
    }
  }

  async function pdf() {
    try {
      await saveReceiptPdf(p);
    } catch (err) {
      Alert.alert(t("money.pdf"), friendlyMessage(err));
    }
  }

  return (
    <Screen scroll edges={[]}>
      <RefreshNote query={payment} />
      <Card>
        <View style={styles.top}>
          <View style={[styles.icon, { backgroundColor: tint.bg }]}>
            <Icon color={tint.fg} size={26} />
          </View>
          <Text variant="money" color={back ? "tealInk" : "ink"} style={styles.amount}>
            {head.amount}
          </Text>
          <Text variant="bodyStrong" style={styles.center}>
            {head.title}
          </Text>
          {/* A badge keeps to the left by itself; the box around it is what gets centred. */}
          <View>
            <Badge label={stateName(head.status)} tone={head.status === "refunded" ? "teal" : back ? "amber" : "neutral"} />
          </View>
        </View>
        <TicketDivider bleed={spacing.md} />
        {head.status === "delayed" ? <Text variant="caption">{t("money.delayedBody")}</Text> : null}
        {paymentRows(p).map((r, i) => (
          <View key={i} accessible accessibilityLabel={`${r.label}: ${r.value}`} style={styles.row}>
            <Text variant="caption" color="inkMuted">
              {r.label}
            </Text>
            <Text variant="caption" selectable style={styles.value}>
              {r.value}
            </Text>
          </View>
        ))}
      </Card>
      {canSavePdf() ? (
        <Button title={t("money.pdf")} variant="secondary" block icon={<Download color={colors.ink} size={18} />} onPress={() => void pdf()} />
      ) : null}
      <Button title={t("money.receipt")} variant="secondary" block icon={<Share2 color={colors.ink} size={18} />} onPress={() => void share()} />
      <View style={styles.help}>
        <TextLink title={t("money.help")} color="amberInk" onPress={() => router.push((p.job_id ? `/help/new?jobId=${p.job_id}` : "/help/account?kind=payment") as Href)} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.sm },
  icon: { width: 52, height: 52, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  amount: { fontSize: 34, lineHeight: 42 },
  center: { textAlign: "center" },
  row: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  value: { flexShrink: 1, textAlign: "right" },
  help: { alignItems: "center" },
});
