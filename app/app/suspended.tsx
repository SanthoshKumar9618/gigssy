import React, { useEffect } from "react";
import { type Href, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { useMe, useMeta } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { PageNotice } from "../src/components/PageNotice";
import { SupportContact } from "../src/components/SupportContact";
import { useT } from "../src/i18n";
import { openLink } from "../src/lib/links";
import { colors } from "../src/theme/tokens";
import { BottomBar, Button, Card, EmptyState, ErrorState, LoadingState, Screen, Text } from "../src/ui";
import { Ban } from "../src/ui/icons";

/**
 * Opened from the "account on hold" alert and from Profile. The API says only that the account is
 * suspended: no reason and no end date, so this page doesn't show any. Asking us to look again
 * opens a case (A2); staff explain the reason there in their own words.
 */
export default function SuspendedScreen() {
  const { t } = useT();
  const router = useRouter();
  const me = useMe();
  const legal = useMeta().data?.legal;

  // The alert can be newer (or much older) than the profile kept on the phone: ask again first.
  const { refetch } = me;
  useEffect(() => void refetch(), [refetch]);

  if (me.isPending || (me.isFetching && me.data?.status !== "suspended")) return <LoadingState label={t("common.loading")} />;
  if (failedToLoad(me)) {
    return <ErrorState message={friendlyMessage(me.error)} onRetry={() => void me.refetch()} />;
  }
  if (me.data.status !== "suspended") {
    return (
      <Screen>
        <EmptyState title={t("suspended.overTitle")} message={t("suspended.overBody")} />
        <Button title={t("kyc.openApp")} variant="accent" block onPress={() => router.replace("/(tabs)/feed")} />
      </Screen>
    );
  }

  return (
    <View style={styles.page}>
      <Screen scroll edges={[]}>
        <PageNotice Icon={Ban} title={t("gate.suspendedTitle")} body={t("suspended.body")} />
        <Card>
          <Text variant="body">{t("suspended.kept")}</Text>
        </Card>
        <SupportContact />
      </Screen>
      <BottomBar>
        <Button title={t("suspended.appeal")} variant="accent" block onPress={() => router.push("/help/account?kind=appeal" as Href)} />
        {legal ? (
          <Button title={t("suspended.rules")} variant="secondary" block onPress={() => openLink(legal.terms_url)} />
        ) : null}
      </BottomBar>
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: colors.paper } });
