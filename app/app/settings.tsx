import React from "react";
import Constants from "expo-constants";
import { useRouter, type Href } from "expo-router";
import { StyleSheet, View } from "react-native";
import { useMyPresence } from "../src/api/presence";
import { useContact, useMeta, useNotificationPrefs } from "../src/api/queries";
import { LanguageList } from "../src/components/LanguageList";
import { MenuCard, MenuRow } from "../src/components/MenuRow";
import { SwitchRow } from "../src/components/SwitchRow";
import { useT } from "../src/i18n";
import { openAppSettings, openLink } from "../src/lib/links";
import { useLocationAllowed } from "../src/lib/location";
import { alertsSummary } from "../src/lib/notifications";
import { UNDO_DAYS } from "../src/lib/privacy";
import { spacing } from "../src/theme/tokens";
import { Screen, Text, TextLink } from "../src/ui";
import { Bell, Mail, MapPin, Smartphone, Trash2 } from "../src/ui/icons";

function phoneLine(c: { phone_last4: string | null; phone_verified: boolean }, t: ReturnType<typeof useT>["t"]): string {
  if (!c.phone_last4) return t("contact.noPhone");
  return t(c.phone_verified ? "settings.ending" : "contact.unchecked", { last4: c.phone_last4 });
}

/** Profile -> Settings (redesign step 4.10): language, alerts, location, account. */
export default function SettingsScreen() {
  const router = useRouter();
  const { t } = useT();
  const contact = useContact().data;
  const prefs = useNotificationPrefs().data;
  const legal = useMeta().data?.legal;
  const located = useLocationAllowed();
  const presence = useMyPresence();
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
      {presence.visible === undefined ? null : (
        <SwitchRow title={t("presence.show")} sub={t("presence.showBody")} value={presence.visible} onChange={presence.save} />
      )}

      <Text variant="label" color="inkMuted">
        {t("settings.account")}
      </Text>
      <MenuCard>
        <MenuRow
          Icon={Smartphone}
          tint="grey"
          title={t("settings.mobile")}
          sub={contact && phoneLine(contact, t)}
          onPress={() => router.push("/change-contact?what=phone" as Href)}
        />
        <MenuRow
          Icon={Mail}
          tint="grey"
          title={t("auth.email")}
          sub={contact && (contact.email_masked ?? t("contact.noEmail"))}
          onPress={() => router.push("/change-contact?what=email" as Href)}
        />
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
