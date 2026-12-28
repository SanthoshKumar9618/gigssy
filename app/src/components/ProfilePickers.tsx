import React from "react";
import { StyleSheet, View } from "react-native";
import type { Category } from "../api/queries";
import { MAX_SKILLS, toggleSkill } from "../lib/profile";
import { spacing } from "../theme/tokens";
import { Chip, Text } from "../ui";
import { useT } from "../i18n";
import { CategoryIcon } from "./CategoryIcon";
import { CategorySelect } from "./CategorySelect";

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
  const picked = categories.filter((c) => value.includes(c.code));
  return (
    <View style={styles.group}>
      <Text variant="label" color="inkMuted">
        {t("edit.skills")}
      </Text>
      <Text variant="caption" color="inkMuted">
        {t("edit.skillsHint", { max: MAX_SKILLS })}
      </Text>
      <CategorySelect
        categories={categories}
        selected={value}
        multiple
        onPick={(code) => onChange(toggleSkill(value, code))}
      />
      {picked.length > 0 ? (
        <View style={styles.chips}>
          {picked.map((c) => (
            <Chip
              key={c.code}
              label={`${c.name}  ×`}
              accessibilityLabel={t("cat.remove", { name: c.name })}
              icon={<CategoryIcon code={c.code} size="sm" />}
              selected
              onPress={() => onChange(toggleSkill(value, c.code))}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
