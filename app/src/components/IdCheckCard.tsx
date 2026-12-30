import React from "react";
import { type Href, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { type StringKey, useT } from "../i18n";
import { type IdCheckState, useIdCheck } from "../lib/idCheck";
import type { ActiveMode } from "../state/RoleContext";
import { colors, spacing } from "../theme/tokens";
import { Card, Text } from "../ui";
import { ChevronRight, ShieldCheck } from "../ui/icons";

function words(state: Exclude<IdCheckState, null>, side: ActiveMode): { title: StringKey; body: StringKey } {
  if (state === "in_review") return { title: "gate.kycReviewTitle", body: "idc.reviewBody" };
  if (state === "rejected") return { title: "idc.rejectedTitle", body: "idc.rejectedBody" };
  return { title: "idc.title", body: side === "client" ? "idc.bodyPost" : "idc.bodyApply" };
}

/**
 * On both home pages until the ID is verified: what is missing and the way there. The ID page
 * itself shows the right next step (start, finish, wait, or why it was refused).
 */
export function IdCheckCard({ side }: { side: ActiveMode }) {
  const router = useRouter();
  const { t } = useT();
  const { state } = useIdCheck();
  if (state === null) return null;
  const { title, body } = words(state, side);
  const ink = state === "rejected" ? colors.coralInk : colors.amberInk;
  return (
    <Card onPress={() => router.push((state === "none" ? "/why-id" : "/(auth)/kyc") as Href)}>
      <View style={styles.row}>
        <ShieldCheck color={ink} size={22} />
        <View style={styles.flex}>
          <Text variant="bodyStrong">{t(title)}</Text>
          <Text variant="caption" color="inkMuted">
            {t(body)}
          </Text>
        </View>
        <ChevronRight color={colors.inkFaint} size={20} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4 },
  flex: { flex: 1 },
});
