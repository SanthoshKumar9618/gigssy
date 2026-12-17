import React, { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Linking, StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useNotificationPrefs } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import type { Schemas } from "../src/api/types";
import { preciseFix } from "../src/lib/location";
import { ALERT_RADII_KM, hhmm, parseQuietHours } from "../src/lib/notifications";
import { push, pushStateKey, type PushState } from "../src/lib/push";
import { spacing } from "../src/theme/tokens";
import { Button, Card, Checkbox, Chip, ErrorState, LoadingState, Screen, Text, TextField } from "../src/ui";
import { useT } from "../src/i18n";

type Prefs = Schemas["PreferencesOut"];

/**
 * Job alerts on/off, how far, quiet hours and where "nearby" is measured from, plus push to
 * this phone (F2.6): asked for only when the person taps "Turn on". Every alert also lands in
 * the inbox, so a phone without push misses nothing.
 */
export default function NotificationSettingsScreen() {
  const { t } = useT();
  const prefs = useNotificationPrefs();
  if (prefs.isPending) return <LoadingState label={t("nset.loading")} />;
  if (failedToLoad(prefs)) {
    return <ErrorState message={friendlyMessage(prefs.error)} onRetry={() => void prefs.refetch()} retrying={prefs.isFetching} />;
  }
  return <SettingsForm initial={prefs.data} />;
}

function SettingsForm({ initial }: { initial: Prefs }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [alertsOn, setAlertsOn] = useState(initial.push_enabled ?? true);
  const [radius, setRadius] = useState(initial.job_alert_radius_km ?? 5);
  const [quietFrom, setQuietFrom] = useState(hhmm(initial.quiet_from));
  const [quietTo, setQuietTo] = useState(hhmm(initial.quiet_to));
  const [alertAt, setAlertAt] = useState<{ lat: number; lng: number } | null>(
    initial.alert_lat != null && initial.alert_lng != null ? { lat: initial.alert_lat, lng: initial.alert_lng } : null,
  );
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => setSaved(false), [alertsOn, radius, quietFrom, quietTo, alertAt]);

  const save = useMutation({
    mutationFn: (body: Prefs) => api.put("/v1/me/notification-prefs", { body }),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.notificationPrefs, data);
      setSaved(true);
    },
    onError: (err) => setError(friendlyMessage(err)),
  });

  async function pinHere() {
    setLocating(true);
    setError(null);
    try {
      setAlertAt(await preciseFix());
    } catch {
      setError(t("nset.gpsFailed"));
    } finally {
      setLocating(false);
    }
  }

  function onSave() {
    setError(null);
    const quiet = parseQuietHours(quietFrom, quietTo);
    if (typeof quiet === "string") {
      setError(quiet);
      return;
    }
    save.mutate({
      push_enabled: alertsOn,
      job_alert_radius_km: radius,
      max_job_pushes_per_day: initial.max_job_pushes_per_day ?? 20,
      ...quiet,
      alert_lat: alertAt?.lat ?? null,
      alert_lng: alertAt?.lng ?? null,
    });
  }

  return (
    <Screen scroll>
      <Card>
        <Checkbox label={t("nset.alertMe")} checked={alertsOn} onChange={setAlertsOn} />
        <Text variant="caption" color="inkMuted">
          {t("nset.ownUpdates")}
        </Text>
      </Card>

      <Text variant="label" color="inkMuted">
        {t("nset.howFar")}
      </Text>
      <View style={styles.chips}>
        {ALERT_RADII_KM.map((km) => (
          <Chip key={km} label={t("nset.km", { km })} selected={radius === km} onPress={() => setRadius(km)} />
        ))}
      </View>

      <Card>
        <Text variant="label" color="inkMuted">
          {t("nset.measureFrom")}
        </Text>
        <Text variant="body">
          {alertAt ? t("nset.spot", { lat: alertAt.lat.toFixed(4), lng: alertAt.lng.toFixed(4) }) : t("nset.notSet")}
        </Text>
        {!alertAt ? (
          <Text variant="caption" color="coralInk">
            {t("nset.noSpot")}
          </Text>
        ) : null}
        <View style={styles.chips}>
          <Button
            title={alertAt ? t("nset.moveHere") : t("nset.useHere")}
            variant="secondary"
            grow
            loading={locating}
            onPress={() => void pinHere()}
          />
          {alertAt ? <Button title={t("nset.removeSpot")} variant="ghost" grow onPress={() => setAlertAt(null)} /> : null}
        </View>
      </Card>

      <Text variant="label" color="inkMuted">
        {t("nset.quiet")}
      </Text>
      <View style={styles.row}>
        <View style={styles.flex}>
          <TextField label={t("nset.from")} value={quietFrom} onChangeText={setQuietFrom} placeholder="22:00" maxLength={5} keyboardType="numbers-and-punctuation" />
        </View>
        <View style={styles.flex}>
          <TextField label={t("nset.to")} value={quietTo} onChangeText={setQuietTo} placeholder="07:00" maxLength={5} keyboardType="numbers-and-punctuation" />
        </View>
      </View>

      <PhonePushCard />

      {error ? (
        <Text variant="caption" color="coralInk" role="alert">
          {error}
        </Text>
      ) : null}
      {saved ? (
        <Text variant="caption" color="tealInk" role="status">
          {t("nset.saved")}
        </Text>
      ) : null}
      <Button title={t("nset.save")} variant="accent" block loading={save.isPending} onPress={onSave} />
    </Screen>
  );
}

/** Push on this phone: the real state, and the one action that can change it. */
function PhonePushCard() {
  const { t } = useT();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void push.enable({ ask: false }).then((s) => alive && setState(s));
    return () => {
      alive = false;
    };
  }, []);

  async function turnOn() {
    setBusy(true);
    try {
      setState(await push.enable({ ask: true }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Text variant="label" color="inkMuted">
        {t("nset.phone")}
      </Text>
      <Text variant="caption" color={state?.kind === "on" ? "tealInk" : "inkMuted"} role="status">
        {state ? t(pushStateKey(state)) : t("nset.pushChecking")}
      </Text>
      {state?.kind === "failed" ? (
        <Text variant="caption" color="coralInk" role="alert">
          {state.message}
        </Text>
      ) : null}
      {state?.kind === "off" || state?.kind === "failed" ? (
        <Button title={t("nset.pushTurnOn")} variant="secondary" block loading={busy} onPress={() => void turnOn()} />
      ) : null}
      {state?.kind === "blocked" ? (
        <Button title={t("nset.pushOpenSettings")} variant="secondary" block onPress={() => void Linking.openSettings()} />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
  row: { flexDirection: "row", gap: spacing.sm },
  flex: { flex: 1 },
});
