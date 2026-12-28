import React from "react";
import { Pressable, StyleSheet } from "react-native";
import { useT } from "../i18n";
import { useSaveGig } from "../lib/useSaveGig";
import { colors, radii, shadows, touch } from "../theme/tokens";
import { Heart } from "../ui/icons";

/** The heart that keeps a gig for later (redesign 6.5): full = saved. */
export function SaveButton({ jobId, saved, title }: { jobId: string; saved: boolean; /** Named in a list with many hearts. */ title?: string }) {
  const { t } = useT();
  const change = useSaveGig();
  const on = change.isPending ? change.variables.save : saved;
  const label = t(on ? "saved.remove" : "saved.save");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on, disabled: change.isPending }}
      accessibilityLabel={title ? `${label}: ${title}` : label}
      disabled={change.isPending}
      onPress={() => change.mutate({ jobId, save: !on })}
      style={({ pressed }) => [styles.base, on && styles.on, pressed && styles.pressed]}
    >
      <Heart color={on ? colors.coralInk : colors.ink} fill={on ? colors.coralInk : "none"} size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    width: touch.minHeight,
    height: touch.minHeight,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.card,
  },
  on: { backgroundColor: colors.coralSoft },
  pressed: { opacity: 0.7 },
});
