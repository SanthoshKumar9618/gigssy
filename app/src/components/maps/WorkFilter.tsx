import React from "react";
import { ScrollView, StyleSheet } from "react-native";
import type { Category } from "../../api/queries";
import { useT } from "../../i18n";
import { stripCategories } from "../../lib/categories";
import { spacing } from "../../theme/tokens";
import { Chip } from "../../ui";
import { CategoryIcon } from "../CategoryIcon";

const NAMED = 2; // skills written out in the chip; the rest as "+3"

/**
 * What the gig map shows, in one row: all work, the skills from the person's profile (by name, so
 * nobody has to guess what "my skills" are), or the picked categories.
 */
export function WorkFilter({
  categories,
  skills,
  bySkills,
  picked,
  onAll,
  onSkills,
  onCategory,
}: {
  categories: Category[];
  /** Empty = no such choice. */
  skills: string[];
  bySkills: boolean;
  picked: string[];
  onAll: () => void;
  onSkills: () => void;
  onCategory: (code: string) => void;
}) {
  const { t } = useT();
  const mine = categories.filter((c) => skills.includes(c.code)).map((c) => c.name);
  const more = mine.length - NAMED;
  const names = mine.slice(0, NAMED).join(", ") + (more > 0 ? ` +${more}` : "");
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={styles.strip}
      contentContainerStyle={styles.row}
    >
      <Chip label={t("wmap.allWork")} selected={picked.length === 0 && !bySkills} onPress={onAll} />
      {mine.length > 0 ? (
        <Chip
          label={t("jmap.mySkills", { names })}
          accessibilityLabel={t("jmap.mySkills", { names: mine.join(", ") })}
          selected={picked.length === 0 && bySkills}
          onPress={onSkills}
        />
      ) : null}
      {stripCategories(categories, skills, picked, categories.length).map((c) => (
        <Chip
          key={c.code}
          label={c.name}
          icon={<CategoryIcon code={c.code} size="sm" />}
          selected={picked.includes(c.code)}
          onPress={() => onCategory(c.code)}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // To the screen edges, so a half chip shows that the row goes on.
  strip: { marginHorizontal: -spacing.md, flexGrow: 0 },
  row: { gap: spacing.sm, paddingHorizontal: spacing.md },
});
