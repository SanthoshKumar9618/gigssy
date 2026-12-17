import React from "react";
import { StyleSheet, View } from "react-native";
import { useT } from "../i18n";
import { type Address, pincodeProblem } from "../lib/profile";
import { spacing } from "../theme/tokens";
import { Text, TextField } from "../ui";

/** Optional home address (any place in India), for the first-run profile step and Edit profile. */
export function AddressFields({ value, onChange }: { value: Address; onChange: (a: Address) => void }) {
  const { t } = useT();
  const set = (part: keyof Address) => (text: string) => onChange({ ...value, [part]: text });
  // Complain only about a finished PIN while typing; the save button checks it again.
  const pinError = value.pincode.length === 6 ? pincodeProblem(value.pincode) : null;
  return (
    <View style={styles.group}>
      <Text variant="label" color="inkMuted">
        {t("addr.title")}
      </Text>
      <Text variant="caption" color="inkMuted">
        {t("addr.hint")}
      </Text>
      <TextField
        label={t("addr.line")}
        value={value.line}
        onChangeText={set("line")}
        autoComplete="street-address"
        maxLength={200}
      />
      <TextField label={t("addr.city")} value={value.city} onChangeText={set("city")} maxLength={80} />
      <TextField label={t("addr.state")} value={value.state} onChangeText={set("state")} maxLength={60} />
      <TextField
        label={t("addr.pincode")}
        value={value.pincode}
        onChangeText={(v) => set("pincode")(v.replace(/\D/g, ""))}
        keyboardType="number-pad"
        autoComplete="postal-code"
        maxLength={6}
        error={pinError}
      />
    </View>
  );
}

const styles = StyleSheet.create({ group: { gap: spacing.sm } });
