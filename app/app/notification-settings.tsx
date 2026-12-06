import React, { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { StyleSheet, View } from "react-native";
import { friendlyMessage } from "../src/api/client";
import { api } from "../src/api/instance";
import { queryKeys, useNotificationPrefs } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import type { Schemas } from "../src/api/types";
import { preciseFix } from "../src/lib/location";
import { ALERT_RADII_KM, hhmm, parseQuietHours } from "../src/lib/notifications";
import { spacing } from "../src/theme/tokens";
import { Button, Card, Checkbox, Chip, ErrorState, LoadingState, Screen, Text, TextField } from "../src/ui";

type Prefs = Schemas["PreferencesOut"];

/**
 * Job alerts on/off, how far, quiet hours and where "nearby" is measured from.
 * Push to the phone needs Firebase + a dev build (BUILD_PHASES F2.6 🔒); until then every
 * alert lands in the inbox, and these settings already decide which job alerts are made.
 */
export default function NotificationSettingsScreen() {
  const prefs = useNotificationPrefs();
  if (prefs.isPending) return <LoadingState label="Loading your settings…" />;
  if (failedToLoad(prefs)) {
    return <ErrorState message={friendlyMessage(prefs.error)} onRetry={() => void prefs.refetch()} retrying={prefs.isFetching} />;
  }
  return <SettingsForm initial={prefs.data} />;
}

function SettingsForm({ initial }: { initial: Prefs }) {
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
      setError("Couldn't get your location. Turn on GPS and allow location, then try again.");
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
        <Checkbox label="Alert me about new gigs nearby" checked={alertsOn} onChange={setAlertsOn} />
        <Text variant="caption" color="inkMuted">
          Updates about your own gigs and applications always reach your inbox.
        </Text>
      </Card>

      <Text variant="label" color="inkMuted">
        How far
      </Text>
      <View style={styles.chips}>
        {ALERT_RADII_KM.map((km) => (
          <Chip key={km} label={`${km} km`} selected={radius === km} onPress={() => setRadius(km)} />
        ))}
      </View>

      <Card>
        <Text variant="label" color="inkMuted">
          Measure “nearby” from
        </Text>
        <Text variant="body">
          {alertAt ? `Your alert spot (${alertAt.lat.toFixed(4)}, ${alertAt.lng.toFixed(4)})` : "Not set yet"}
        </Text>
        {!alertAt ? (
          <Text variant="caption" color="coralInk">
            You get no new-gig alerts until you set a spot. Stand where you usually work from
            and tap the button.
          </Text>
        ) : null}
        <View style={styles.chips}>
          <Button
            title={alertAt ? "Move it to where I am now" : "Use where I am now"}
            variant="secondary"
            loading={locating}
            onPress={() => void pinHere()}
          />
          {alertAt ? <Button title="Remove spot" variant="ghost" onPress={() => setAlertAt(null)} /> : null}
        </View>
      </Card>

      <Text variant="label" color="inkMuted">
        Quiet hours (IST, optional)
      </Text>
      <View style={styles.row}>
        <View style={styles.flex}>
          <TextField label="From" value={quietFrom} onChangeText={setQuietFrom} placeholder="22:00" maxLength={5} keyboardType="numbers-and-punctuation" />
        </View>
        <View style={styles.flex}>
          <TextField label="To" value={quietTo} onChangeText={setQuietTo} placeholder="07:00" maxLength={5} keyboardType="numbers-and-punctuation" />
        </View>
      </View>

      <Card>
        <Text variant="label" color="inkMuted">
          Phone notifications
        </Text>
        <Text variant="caption" color="inkMuted">
          Not switched on yet: push needs the Firebase setup and the Gigssy app build. Until
          then, every alert waits for you in the inbox.
        </Text>
      </Card>

      {error ? (
        <Text variant="caption" color="coralInk" role="alert">
          {error}
        </Text>
      ) : null}
      {saved ? (
        <Text variant="caption" color="tealInk" role="status">
          Saved.
        </Text>
      ) : null}
      <Button title="Save settings" variant="accent" block loading={save.isPending} onPress={onSave} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
  row: { flexDirection: "row", gap: spacing.sm },
  flex: { flex: 1 },
});
