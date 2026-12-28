import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "expo-router";
import { PermissionIntro } from "../src/components/PermissionIntro";
import { useT } from "../src/i18n";
import { push } from "../src/lib/push";
import { LoadingState } from "../src/ui";
import { Bell } from "../src/ui/icons";

/**
 * The last step of a new sign-up (step 6.1): why alerts help, then the phone's own question.
 * Only shown where a "yes" would work: with alerts already on, refused for good, or a phone or
 * build without push, it goes straight to the app. Later it is in Notification settings.
 */
export default function AllowNotificationsScreen() {
  const { t } = useT();
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const openApp = useCallback(() => router.replace("/(tabs)/feed"), [router]);

  useEffect(() => {
    let alive = true;
    push
      .enable({ ask: false })
      .then((s) => {
        if (!alive) return;
        if (s.kind === "off") setReady(true);
        else openApp();
      })
      .catch(() => alive && openApp());
    return () => {
      alive = false;
    };
  }, [openApp]);

  function turnOn() {
    setBusy(true);
    // Whatever the answer, sign-up goes on: Notification settings shows the state and any problem.
    void push
      .enable({ ask: true })
      .catch(() => undefined)
      .finally(openApp);
  }

  if (!ready) return <LoadingState label={t("start.loading")} />;
  return (
    <PermissionIntro
      topInset
      Icon={Bell}
      tone="amber"
      title={t("askPush.title")}
      body={t("askPush.body")}
      points={[t("askPush.p1"), t("askPush.p2"), t("askPush.p3")]}
      actionTitle={t("nset.pushTurnOn")}
      onAction={turnOn}
      busy={busy}
      laterTitle={t("apply.notNow")}
      onLater={openApp}
    />
  );
}
