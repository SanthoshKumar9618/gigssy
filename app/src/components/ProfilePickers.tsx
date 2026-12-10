import React from "react";
import { StyleSheet, View } from "react-native";
import type { Category } from "../api/queries";
import { MAX_SKILLS, toggleSkill } from "../lib/profile";
import { spacing } from "../theme/tokens";
import { Chip, Text } from "../ui";
import { useT } from "../i18n";

export interface City {
  code: string;
  name: string;
  is_live: boolean;
}

/** Home city: only cities Gigssy is live in can be picked (the server checks this too). */
export function CityPicker({
  cities,
  value,
  onChange,
}: {
  cities: City[];
  value: string | null;
  onChange: (code: string) => void;
}) {
  const { t } = useT();
  const live = cities.filter((c) => c.is_live);
  return (
    <View style={styles.group}>
      <Text variant="label" color="inkMuted">
        {t("edit.homeCity")}
      </Text>
      <View style={styles.chips}>
        {live.map((c) => (
          <Chip key={c.code} label={c.name} selected={value === c.code} onPress={() => onChange(c.code)} />
        ))}
      </View>
      {live.length === 0 ? (
        <Text variant="caption" color="coralInk">
          {t("edit.noCities")}
        </Text>
      ) : null}
    </View>
  );
}

/** Skills = the categories a freelancer gets job alerts for. None picked = every category. */
export function SkillPicker({
  categories,
  value,
  onChange,
}: {
  categories: Category[];
  value: string[];
  onChange: (skills: string[]) => void;
}) {
  const { t } = useT();
  return (
    <View style={styles.group}>
      <Text variant="label" color="inkMuted">
        {t("edit.skills")}
      </Text>
      <Text variant="caption" color="inkMuted">
        {t("edit.skillsHint", { max: MAX_SKILLS })}
      </Text>
      <View style={styles.chips}>
        {categories.map((c) => (
          <Chip
            key={c.code}
            label={c.name}
            selected={value.includes(c.code)}
            onPress={() => onChange(toggleSkill(value, c.code))}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
