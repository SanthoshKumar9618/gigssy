import React from "react";
import { StyleSheet, View } from "react-native";
import { useT } from "../i18n";
import type { ApplyBlock } from "../lib/applyGate";
import { formatRupeesFromPaise, formatStart } from "../lib/format";
import { colors, fonts, shadows, spacing } from "../theme/tokens";
import { Button, Sheet, Text, TextField } from "../ui";
import { CircleAlert, Clock, IdCard, SendHorizontal, ShieldCheck, Users, Wallet } from "../ui/icons";
import { CategoryIcon, categoryStyle } from "./CategoryIcon";

const LILAC = categoryStyle("event_staff");

/** The picture for a reason: what it is about, and red only for a stop the person can't fix now. */
function reasonLook(code: string): { Icon: typeof Clock; bg: string; fg: string } {
  if (code.startsWith("KYC")) return { Icon: IdCard, bg: LILAC.bg, fg: LILAC.fg };
  if (code.startsWith("POLICE")) return { Icon: ShieldCheck, bg: colors.amberSoft, fg: colors.amberInk };
  if (code === "PLAN_REQUIRED") return { Icon: Wallet, bg: colors.amberSoft, fg: colors.amberInk };
  if (code === "APPLY_BANNED") return { Icon: Clock, bg: colors.coralSoft, fg: colors.coralInk };
  if (code === "ACCOUNT_SUSPENDED" || code === "BLOCKED") return { Icon: CircleAlert, bg: colors.coralSoft, fg: colors.coralInk };
  return { Icon: code === "SLOTS_FULL" ? Users : CircleAlert, bg: colors.neutralSoft, fg: colors.neutralInk };
}

/** Why someone can't apply. `large` fills the sheet; without it, one row for a card on the page. */
export function ApplyReason({ block, large = false }: { block: ApplyBlock; large?: boolean }) {
  const { Icon, bg, fg } = reasonLook(block.code);
  return (
    <View style={large ? styles.reasonLarge : styles.reasonRow}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[large ? styles.tileLarge : styles.tile, { backgroundColor: bg }]}
      >
        <Icon color={fg} size={large ? 40 : 20} strokeWidth={large ? 1.8 : 2} />
      </View>
      <View style={large ? styles.reasonTextLarge : styles.flex}>
        <Text variant={large ? "title" : "bodyStrong"} role="alert" style={large && styles.center}>
          {block.title}
        </Text>
        <Text variant={large ? "body" : "caption"} color="inkMuted" style={large && styles.center}>
          {block.message}
        </Text>
      </View>
    </View>
  );
}

export interface ApplySheetProps {
  visible: boolean;
  onClose: () => void;
  job: { title: string; category: string; starts_at: string; area_label: string; pay_paise: number };
  note: string;
  onNote: (note: string) => void;
  sending: boolean;
  onSend: () => void;
  /** The request didn't get through: said here, and the same button tries again. */
  error: string | null;
  /** The server said no: takes the place of the form. */
  refusal: ApplyBlock | null;
  onFix: (fix: ApplyBlock["action"]) => void;
}

/** Applying to a gig: what it is, an optional note, that there is no fee, and one button (step 4.4). */
export function ApplySheet({ visible, onClose, job, note, onNote, sending, onSend, error, refusal, onFix }: ApplySheetProps) {
  const { t } = useT();
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      busy={sending}
      footer={
        <>
          {error && !refusal ? (
            <Text variant="caption" color="coralInk" role="alert" accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : null}
          {refusal ? (
            refusal.action ? <Button title={refusal.action.label} block onPress={() => onFix(refusal.action)} /> : null
          ) : (
            <Button
              title={t("apply.send")}
              block
              loading={sending}
              loadingTitle={t("apply.sending")}
              iconAfter={<SendHorizontal color={colors.onPrimary} size={18} />}
              onPress={onSend}
            />
          )}
          <Button title={t(refusal ? "feed.closeDistance" : "apply.notNow")} variant="secondary" block disabled={sending} onPress={onClose} />
        </>
      }
    >
      {refusal ? (
        <ApplyReason block={refusal} large />
      ) : (
        <>
          <Text variant="title" role="heading">
            {t("apply.title")}
          </Text>
          <View style={styles.gig}>
            <CategoryIcon code={job.category} size="lg" />
            <View style={styles.flex}>
              <Text variant="bodyStrong" style={styles.strong} numberOfLines={2}>
                {job.title}
              </Text>
              <Text variant="caption" color="inkMuted">
                {`${formatStart(job.starts_at)} · ${job.area_label} · ${formatRupeesFromPaise(job.pay_paise)}`}
              </Text>
            </View>
          </View>
          <TextField
            label={t("job.noteLabel")}
            value={note}
            onChangeText={onNote}
            editable={!sending}
            maxLength={300}
            multiline
            placeholder={t("apply.placeholder")}
            hint={t("job.noteHint")}
            style={styles.note}
          />
          <View style={styles.cost}>
            <ShieldCheck color={colors.tealInk} size={18} />
            <Text variant="caption" color="tealInk" style={styles.flex}>
              {t("apply.free")}
            </Text>
          </View>
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { textAlign: "center" },
  strong: { fontFamily: fonts.sansBold },
  gig: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 4,
    padding: spacing.sm + 4,
    borderRadius: 18,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  note: { minHeight: 88, paddingTop: spacing.sm + 4, textAlignVertical: "top" },
  cost: { flexDirection: "row", gap: spacing.sm + 2, padding: spacing.sm + 4, borderRadius: 16, backgroundColor: colors.tealSoft },
  reasonRow: { flexDirection: "row", gap: spacing.sm + 4 },
  reasonLarge: { alignItems: "center", gap: spacing.md, paddingVertical: spacing.md },
  reasonTextLarge: { gap: spacing.sm },
  tile: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  tileLarge: { width: 84, height: 84, borderRadius: 28, alignItems: "center", justifyContent: "center" },
});
