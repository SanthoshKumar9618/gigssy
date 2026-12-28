import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { StyleSheet, View } from "react-native";
import { friendlyMessage } from "../api/client";
import { api } from "../api/instance";
import { queryKeys } from "../api/queries";
import { useT } from "../i18n";
import { formatRupeesFromPaise } from "../lib/format";
import { parseGoal } from "../lib/stats";
import { spacing } from "../theme/tokens";
import { Button, Chip, Sheet, Text, TextField } from "../ui";

const QUICK = [5_000, 10_000, 20_000];

/** Set, change or remove the monthly goal. Mounted only while it is open. */
export function GoalSheet({ goalPaise, onClose }: { goalPaise: number | null; onClose: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [text, setText] = useState(goalPaise ? String(goalPaise / 100) : "");
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (paise: number | null) =>
      paise == null ? api.delete("/v1/me/goal") : api.put("/v1/me/goal", { body: { monthly_paise: paise } }),
    // Waited for, so the page behind already shows the new goal when the sheet closes.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.workStats }).then(onClose),
    onError: (err) => setError(friendlyMessage(err)),
  });

  function submit() {
    const goal = parseGoal(text);
    if (typeof goal === "string") setError(goal);
    else save.mutate(goal);
  }

  return (
    <Sheet
      visible
      busy={save.isPending}
      onClose={onClose}
      footer={
        <>
          <Button title={t("goal.save")} variant="accent" block loading={save.isPending} onPress={submit} />
          {goalPaise ? (
            <Button title={t("goal.remove")} variant="ghost" block disabled={save.isPending} onPress={() => save.mutate(null)} />
          ) : null}
        </>
      }
    >
      <Text variant="title" accessibilityRole="header">
        {t("goal.sheetTitle")}
      </Text>
      <TextField
        label={t("goal.perMonth")}
        prefix="₹"
        keyboardType="number-pad"
        maxLength={9}
        value={text}
        error={error}
        hint={t("goal.private")}
        onChangeText={(v) => {
          setText(v);
          setError(null);
        }}
      />
      <View style={styles.chips}>
        {QUICK.map((rupees) => (
          <Chip
            key={rupees}
            label={formatRupeesFromPaise(rupees * 100)}
            selected={text === String(rupees)}
            onPress={() => {
              setText(String(rupees));
              setError(null);
            }}
          />
        ))}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({ chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm } });
