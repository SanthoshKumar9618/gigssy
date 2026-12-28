import React from "react";
import Constants from "expo-constants";
import { useRouter, type Href } from "expo-router";
import { StyleSheet, View } from "react-native";
import { useMe, useMeta, useNotificationPrefs } from "../src/api/queries";
import { LanguageList } from "../src/components/LanguageList";
import { MenuCard, MenuRow } from "../src/components/MenuRow";
import { useT } from "../src/i18n";
import { openAppSettings, openLink } from "../src/lib/links";
import { useLocationAllowed } from "../src/lib/location";
import { alertsSummary } from "../src/lib/notifications";
import { UNDO_DAYS } from "../src/lib/privacy";
import { spacing } from "../src/theme/tokens";
import { Screen, Text, TextLink } from "../src/ui";
import { Bell, MapPin, Smartphone, Trash2 } from "../src/ui/icons";

/** Profile -> Settings (redesign step 4.10): language, alerts, location, account. */
export default function SettingsScreen() {
  const router = useRouter();
  const { t } = useT();
  const me = useMe().data;
  const prefs = useNotificationPrefs().data;
  const legal = useMeta().data?.legal;
  const located = useLocationAllowed();
  const version = Constants.expoConfig?.version;

  return (
    <Screen scroll>
      <LanguageList />

      <Text variant="label" color="inkMuted">
        {t("settings.app")}
      </Text>
      <MenuCard>
        <MenuRow
          Icon={Bell}
          tint="blue"
          title={t("profile.notificationSettings")}
          sub={prefs ? alertsSummary(prefs) : undefined}
          onPress={() => router.push("/notification-settings")}
        />
        <MenuRow
          Icon={MapPin}
          tint="teal"
          title={t("loc.title")}
          sub={located === null ? undefined : t(located ? "settings.locationOn" : "settings.locationOff")}
          onPress={openAppSettings}
        />
      </MenuCard>

      <Text variant="label" color="inkMuted">
        {t("settings.account")}
      </Text>
      <MenuCard>
        {me ? (
          // No arrow: a number can't be changed in the app yet.
          <MenuRow
            Icon={Smartphone}
            tint="grey"
            title={t("settings.mobile")}
            sub={t("settings.ending", { last4: me.phone_last4 })}
          />
        ) : null}
        <MenuRow
          Icon={Trash2}
          tint="coral"
          title={t("privacy.delete")}
          sub={t("settings.undo", { days: UNDO_DAYS })}
          onPress={() => router.push("/delete-account" as Href)}
        />
      </MenuCard>

      <View style={styles.foot}>
        {legal ? (
          <>
            <TextLink title={t("terms.readTerms")} onPress={() => openLink(legal.terms_url)} />
            <TextLink title={t("terms.readPrivacy")} onPress={() => openLink(legal.privacy_url)} />
          </>
        ) : null}
        {version ? (
          <Text variant="caption" color="inkMuted">
            {`Gigssy ${version}`}
          </Text>
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ foot: { alignItems: "center", gap: spacing.xs } });
