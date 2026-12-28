import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { LANGUAGES, useT } from "../i18n";
import { colors, fonts, radii, spacing, touch } from "../theme/tokens";
import { Text } from "../ui";
import { MenuCard } from "./MenuRow";

/** F5.4: each choice is written in its own script, so anyone can find theirs. */
export function LanguageList() {
  const { lang, setLang, t } = useT();
  return (
    <View style={styles.wrap}>
      <Text variant="label" color="inkMuted">
        {t("language.title")}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={t("language.title")}>
        <MenuCard>
          {LANGUAGES.map((l) => {
            const on = lang === l.code;
            return (
              <Pressable
                key={l.code}
                accessibilityRole="radio"
                accessibilityLabel={l.code === "en" ? l.english : `${l.native}, ${l.english}`}
                accessibilityState={{ checked: on }}
                onPress={() => setLang(l.code)}
                style={styles.row}
              >
                <View style={styles.flex}>
                  <Text variant="bodyStrong" style={styles.name}>
                    {l.native}
                  </Text>
                  {l.code === "en" ? null : (
                    <Text variant="caption" color="inkMuted">
                      {l.english}
                    </Text>
                  )}
                </View>
                <View style={[styles.radio, on && styles.radioOn]}>{on ? <View style={styles.dot} /> : null}</View>
              </Pressable>
            );
          })}
        </MenuCard>
      </View>
      <Text variant="caption" color="inkMuted">
        {t("language.hint")}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  flex: { flex: 1 },
  name: { fontFamily: fonts.sansBold, fontSize: 16 },
  row: {
    minHeight: touch.minHeight + 8,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 4,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.inkMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  radioOn: { borderColor: colors.amber },
  dot: { width: 12, height: 12, borderRadius: radii.pill, backgroundColor: colors.amber },
});
