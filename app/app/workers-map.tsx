import React, { useState } from "react";
import { useRouter } from "expo-router";
import { ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useMe, useMeta } from "../src/api/queries";
import { CategoryIcon } from "../src/components/CategoryIcon";
import { WorkerMap } from "../src/components/maps/WorkerMap";
import { useT } from "../src/i18n";
import { colors, spacing } from "../src/theme/tokens";
import { Button, Chip, LoadingState, Text } from "../src/ui";

/** The pilot city, until the person has chosen a home city. */
const BENGALURU = { lat: 12.9716, lng: 77.5946 };

/**
 * For a client deciding where or whether to post (M4): roughly how many ID-verified workers are
 * around. Only counts per area; nobody's place, name or profile can be opened from here.
 */
export default function WorkersMapScreen() {
  const router = useRouter();
  const { t } = useT();
  const me = useMe();
  const meta = useMeta();
  const [category, setCategory] = useState<string | null>(null);

  // The map keeps the place it opened at, so wait for the home city. A failed read must not
  // hold the map back: it then opens on the pilot city.
  if (me.isPending || meta.isPending) return <LoadingState label={t("map.loading")} />;
  const home = meta.data?.cities.find((c) => c.code === me.data?.home_city_code);
  const start = home?.lat != null && home.lng != null ? { lat: home.lat, lng: home.lng } : BENGALURU;

  return (
    <SafeAreaView style={styles.page} edges={["bottom"]}>
      <View style={styles.filters}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Chip label={t("wmap.allWork")} selected={category === null} onPress={() => setCategory(null)} />
          {(meta.data?.categories ?? []).map((c) => (
            <Chip
              key={c.code}
              label={c.name}
              icon={<CategoryIcon code={c.code} size="sm" />}
              selected={category === c.code}
              onPress={() => setCategory(c.code)}
            />
          ))}
        </ScrollView>
      </View>
      <WorkerMap start={start} category={category} />
      <View style={styles.foot}>
        <Text variant="caption" color="inkMuted">
          {t("wmap.about")}
        </Text>
        <Button title={t("posts.new")} variant="accent" block onPress={() => router.push("/jobs/new")} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.surface },
  filters: { paddingVertical: spacing.sm },
  chips: { gap: spacing.sm, paddingHorizontal: spacing.md },
  foot: { gap: spacing.md, padding: spacing.md, paddingTop: spacing.xs },
});
