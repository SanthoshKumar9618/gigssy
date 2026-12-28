import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Constants from "expo-constants";
import { BackHandler, Modal, Platform, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../api/client";
import { api } from "../api/instance";
import { isTooOld, useTooOld } from "../api/upgrade";
import { useT } from "../i18n";
import { openLink } from "../lib/links";
import { colors, spacing } from "../theme/tokens";
import { BottomBar, Button, Screen, Text } from "../ui";
import { Download } from "../ui/icons";
import { PageNotice } from "./PageNotice";

/** The Play Store page of this very build. No iPhone link yet: that needs the App Store id. */
function storeUrl(): string | null {
  const id = Constants.expoConfig?.android?.package;
  return Platform.OS === "android" && id ? `https://play.google.com/store/apps/details?id=${id}` : null;
}

/**
 * Covers the whole app while the server refuses this version (step 6.1). A cover, not a route:
 * the page underneath stays as it was if the server starts accepting the version again.
 */
export function UpdateGate() {
  const tooOld = useTooOld();
  return (
    <Modal visible={tooOld} animationType="fade" onRequestClose={() => BackHandler.exitApp()}>
      {tooOld ? <UpdateScreen /> : null}
    </Modal>
  );
}

function UpdateScreen() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const store = storeUrl();

  async function checkAgain() {
    setChecking(true);
    setNote(null);
    try {
      await api.get("/v1/meta", { anonymous: true }); // a good answer takes this page away
      void queryClient.invalidateQueries();
    } catch (err) {
      setNote(isTooOld() ? t("update.stillOld") : friendlyMessage(err));
    }
    setChecking(false);
  }

  return (
    <View style={styles.page}>
      <Screen scroll edges={["top"]} style={styles.middle}>
        <PageNotice Icon={Download} tone="amber" title={t("update.title")} body={t("update.body")} />
        {store ? null : (
          <Text variant="body" style={styles.center}>
            {t("update.byHand")}
          </Text>
        )}
      </Screen>
      <BottomBar>
        {note ? (
          <Text variant="caption" color="coralInk" role="alert" style={styles.center}>
            {note}
          </Text>
        ) : null}
        {store ? <Button title={t("update.open")} variant="accent" block onPress={() => openLink(store)} /> : null}
        <Button title={t("update.check")} variant="ghost" block loading={checking} onPress={() => void checkAgain()} />
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  middle: { flexGrow: 1, justifyContent: "center", gap: spacing.md },
  center: { textAlign: "center" },
});
