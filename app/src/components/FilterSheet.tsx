import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { DEFAULT_FEED_RADIUS_KM, FEED_RADII_KM, useFeed, type Category } from "../api/queries";
import { useT, type StringKey } from "../i18n";
import { formatRupeesFromPaise } from "../lib/format";
import { MIN_PAYS, STARTS, type GigFilters, type StartsWhen } from "../lib/gigFilters";
import type { Coords } from "../lib/location";
import { spacing } from "../theme/tokens";
import { Button, Chip, Sheet, Text, TextLink } from "../ui";
import { CategoryIcon } from "./CategoryIcon";

const WHEN: Record<StartsWhen, StringKey> = {
  soon: "filters.soon",
  today: "filters.today",
  tomorrow: "filters.tomorrow",
  week: "filters.week",
};

/**
 * Find work → Filters (redesign 6.5). Nothing changes behind the sheet until the button is
 * pressed; the button says how many gigs the choices find. The map shows whatever part of the
 * city is on the screen, so there is no distance to choose there and no number to promise.
 */
export function FilterSheet({
  value,
  coords,
  search,
  categories,
  onMap,
  onApply,
  onClose,
}: {
  value: GigFilters;
  coords: Coords;
  search: string | null;
  categories: Category[];
  onMap: boolean;
  onApply: (next: GigFilters) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const [draft, setDraft] = useState(value);
  const set = (part: Partial<GigFilters>) => setDraft((d) => ({ ...d, ...part }));
  const found = useFeed(onMap ? null : coords, draft, search);
  const n = found.data?.pages.reduce((sum, page) => sum + page.items.length, 0);

  let show = t("filters.show");
  if (!onMap && n !== undefined) {
    if (found.hasNextPage) show = t("filters.showMany", { n });
    else show = n === 0 ? t("filters.showNone") : n === 1 ? t("filters.showOne") : t("filters.showN", { n });
  }

  return (
    <Sheet visible onClose={onClose} footer={<Button title={show} variant="accent" block onPress={() => onApply(draft)} />}>
      <View style={styles.head}>
        <Text variant="title" role="heading">
          {t("filters.title")}
        </Text>
        <TextLink
          title={t("filters.reset")}
          onPress={() => setDraft({ categories: [], radiusKm: onMap ? value.radiusKm : DEFAULT_FEED_RADIUS_KM, starts: null, minPay: null })}
        />
      </View>

      {onMap ? null : (
        <Group title={t("filters.distance")}>
          {FEED_RADII_KM.map((r) => (
            <Chip key={r} label={t("feed.within", { km: r })} selected={draft.radiusKm === r} onPress={() => set({ radiusKm: r })} />
          ))}
        </Group>
      )}
      <Group title={t("filters.starts")}>
        <Chip label={t("filters.anyTime")} selected={draft.starts === null} onPress={() => set({ starts: null })} />
        {STARTS.map((s) => (
          <Chip key={s} label={t(WHEN[s])} selected={draft.starts === s} onPress={() => set({ starts: s })} />
        ))}
      </Group>
      <Group title={t("filters.pay")} note={t("filters.payNote")}>
        <Chip label={t("filters.anyPay")} selected={draft.minPay === null} onPress={() => set({ minPay: null })} />
        {MIN_PAYS.map((p) => (
          <Chip key={p} label={formatRupeesFromPaise(p * 100)} selected={draft.minPay === p} onPress={() => set({ minPay: p })} />
        ))}
      </Group>
      {categories.length > 0 ? (
        <Group title={t("filters.categories")} testID="filter-categories">
          <Chip label={t("cat.all")} selected={draft.categories.length === 0} onPress={() => set({ categories: [] })} />
          {categories.map((c) => {
            const on = draft.categories.includes(c.code);
            return (
              <Chip
                key={c.code}
                label={c.name}
                icon={<CategoryIcon code={c.code} size="sm" />}
                selected={on}
                onPress={() => set({ categories: on ? draft.categories.filter((x) => x !== c.code) : [...draft.categories, c.code] })}
              />
            );
          })}
        </Group>
      ) : null}
      <Text variant="caption" color="inkMuted">
        {t("filters.verified")}
      </Text>
    </Sheet>
  );
}

function Group({ title, note, testID, children }: { title: string; note?: string; testID?: string; children: React.ReactNode }) {
  return (
    <View testID={testID} style={styles.group}>
      <Text variant="label" color="inkMuted">
        {title}
      </Text>
      <View style={styles.chips}>{children}</View>
      {note ? (
        <Text variant="caption" color="inkMuted">
          {note}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  group: { gap: spacing.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
