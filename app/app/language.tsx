import React from "react";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LANGUAGES, useT } from "../src/i18n";
import { colors, fonts, radii, shadows, spacing } from "../src/theme/tokens";
import { BottomBar, Button, HeroGradient, Logo, Screen, Text } from "../src/ui";
import { ArrowRight } from "../src/ui/icons";

/** Shown whatever language is on, so everyone finds one line they can read. */
const IN_OTHER_SCRIPTS = "भाषा चुनें · ಭಾಷೆ ಆಯ್ಕೆಮಾಡಿ · భాష ఎంచుకోండి";

/** The very first page on a new phone (redesign step 4.12). Later it is changed in Settings. */
export default function LanguageScreen() {
  const { t, lang, setLang } = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.page}>
      <HeroGradient straight style={[styles.hero, { paddingTop: insets.top + spacing.lg }]}>
        <Logo size={44} tagline={false} />
        <Text variant="display" role="heading">
          {t("language.choose")}
        </Text>
        <Text variant="body" color="inkMuted" style={styles.scripts}>
          {IN_OTHER_SCRIPTS}
        </Text>
      </HeroGradient>
      <Screen scroll edges={[]}>
        <View accessibilityRole="radiogroup" accessibilityLabel={t("language.choose")} style={styles.list}>
          {LANGUAGES.map((l) => {
            const on = lang === l.code;
            return (
              <Pressable
                key={l.code}
                accessibilityRole="radio"
                accessibilityLabel={l.code === "en" ? l.english : `${l.native}, ${l.english}`}
                accessibilityState={{ checked: on }}
                onPress={() => setLang(l.code)}
                style={[styles.row, on && styles.rowOn]}
              >
                <View style={styles.flex}>
                  <Text variant="heading" style={styles.native}>
                    {l.native}
                  </Text>
                  <Text variant="caption" color="inkMuted">
                    {l.english}
                  </Text>
                </View>
                <View style={[styles.radio, on && styles.radioOn]}>{on ? <View style={styles.dot} /> : null}</View>
              </Pressable>
            );
          })}
        </View>
        <Text variant="caption" color="inkMuted" style={styles.center}>
          {t("language.later")}
        </Text>
      </Screen>
      <BottomBar>
        <Button
          title={t("onb.continue")}
          variant="accent"
          block
          iconAfter={<ArrowRight color={colors.onPrimary} size={18} />}
          onPress={() => {
            setLang(lang); // English was never tapped: save it too, so this page isn't shown again
            router.replace("/(auth)/login");
          }}
        />
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  center: { textAlign: "center" },
  hero: { gap: 14, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  scripts: { lineHeight: 28 }, // three Indian scripts on one line, also while the app is in English
  list: { gap: spacing.sm + 2 },
  row: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 18,
    paddingVertical: spacing.sm,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: "transparent",
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  rowOn: { borderColor: colors.amber },
  native: { fontFamily: fonts.sansBold, fontSize: 22, lineHeight: 32 },
  radio: {
    width: 24,
    height: 24,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.inkMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  radioOn: { borderColor: colors.amber },
  dot: { width: 12, height: 12, borderRadius: radii.pill, backgroundColor: colors.amber },
});
