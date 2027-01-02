import React from "react";
import { StyleSheet, View } from "react-native";
import { useMeta } from "../api/queries";
import { useT } from "../i18n";
import { openLink } from "../lib/links";
import { TextLink } from "../ui";

/** Opens the website's refund page, which is beside the terms. Nothing shows until the address is known. */
export function RefundRulesLink() {
  const { t } = useT();
  const terms = useMeta().data?.legal?.terms_url;
  if (!terms) return null;
  return (
    <View style={styles.center}>
      <TextLink title={t("pay.refundRules")} onPress={() => openLink(terms.replace(/\/terms\/?$/, "/refunds"))} />
    </View>
  );
}

const styles = StyleSheet.create({ center: { alignItems: "center" } });
