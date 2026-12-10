import React, { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Linking, Platform, StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useMeta } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { areaNameFor, preciseFix, useCurrentLocation, type Coords } from "../../src/lib/location";
import { mapsUrl } from "../../src/lib/maps";
import {
  buildPostJobBody,
  validatePostJob,
  type PayUnit,
  type PostJobErrors,
  type PostJobForm,
} from "../../src/lib/postJob";
import { spacing } from "../../src/theme/tokens";
import { Button, Card, Chip, ErrorState, LoadingState, Screen, Text, TextField } from "../../src/ui";
import { type StringKey, useT } from "../../src/i18n";

const PAY_UNITS: { code: PayUnit; label: StringKey }[] = [
  { code: "fixed", label: "pay.fixed" },
  { code: "hour", label: "pay.hour" },
  { code: "half_day", label: "pay.halfDay" },
  { code: "day", label: "pay.day" },
];
const DAYS: { offset: number; label: StringKey }[] = [
  { offset: 0, label: "day.today" },
  { offset: 1, label: "day.tomorrow" },
  { offset: 2, label: "day.after" },
];

export default function PostGigScreen() {
  const router = useRouter();
  const { t } = useT();
  const queryClient = useQueryClient();
  const meta = useMeta();
  const { state: loc, retry: retryLocation } = useCurrentLocation();
  const submitKey = useRef(makeIdempotencyKey());

  const [form, setForm] = useState<PostJobForm>({
    category: null,
    title: "",
    description: "",
    pay: "",
    payUnit: "fixed",
    payNote: "",
    slots: "1",
    dayOffset: 0,
    startTime: "",
    hours: "4",
    areaLabel: "",
    address: "",
  });
  const set = <K extends keyof PostJobForm>(key: K) => (value: PostJobForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  // The gig's map pin: starts at the phone's position; "Pin my exact spot" takes a fresh GPS fix.
  const [pin, setPin] = useState<Coords | null>(null);
  const [pinning, setPinning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<PostJobErrors>({});

  useEffect(() => {
    if (loc.status === "ready") setPin((cur) => cur ?? loc.coords);
  }, [loc]);

  // Suggest the neighbourhood from the pin; the person can change it.
  useEffect(() => {
    if (!pin || form.areaLabel) return;
    void areaNameFor(pin).then((name) => name && setForm((f) => (f.areaLabel ? f : { ...f, areaLabel: name })));
  }, [pin, form.areaLabel]);

  async function repin() {
    setPinning(true);
    try {
      setPin(await preciseFix());
      setFieldErrors((e) => ({ ...e, pin: undefined }));
    } catch {
      setError(t("newJob.gpsFailed"));
    } finally {
      setPinning(false);
    }
  }

  function openPinInMaps() {
    if (!pin) return;
    void Linking.openURL(mapsUrl(pin.lat, pin.lng, Platform.OS));
  }

  const post = useMutation({
    mutationFn: () => api.post("/v1/jobs", { idempotencyKey: submitKey.current, body: buildPostJobBody(form, pin!) }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
      void queryClient.invalidateQueries({ queryKey: queryKeys.feedAll });
      router.replace({ pathname: "/jobs/posted", params: { id: created.job_id, title: form.title.trim() } });
    },
    onError: (err) => {
      submitKey.current = makeIdempotencyKey(); // the server rejected it: a fixed form is a new post
      if (isApiError(err, "KYC_REQUIRED")) {
        router.push("/(auth)/kyc");
      } else {
        setError(friendlyMessage(err));
      }
    },
  });

  function validate(): boolean {
    const e = validatePostJob(form, pin);
    setFieldErrors(e);
    return Object.keys(e).length === 0;
  }

  if (loc.status === "loading" || meta.isPending) return <LoadingState label={t("newJob.loading")} />;
  if (failedToLoad(meta)) return <ErrorState message={friendlyMessage(meta.error)} onRetry={() => void meta.refetch()} />;
  if (loc.status !== "ready") {
    return (
      <ErrorState
        message={t("newJob.needLocation")}
        onRetry={() => void retryLocation()}
      />
    );
  }

  return (
    <Screen scroll>
      <Text variant="caption" color="inkMuted">
        {t("newJob.privacy")}
      </Text>

      <Text variant="label" color="inkMuted">
        {t("newJob.category")}
      </Text>
      <View style={styles.chips}>
        {meta.data.categories.map((c) => (
          <Chip key={c.code} label={c.name} selected={form.category === c.code} onPress={() => set("category")(c.code)} />
        ))}
      </View>
      {fieldErrors.category ? (
        <Text variant="caption" color="coralInk" role="alert">
          {fieldErrors.category}
        </Text>
      ) : null}

      <TextField label={t("newJob.title")} value={form.title} onChangeText={set("title")} maxLength={120} placeholder={t("newJob.titlePlaceholder")} error={fieldErrors.title} />
      <TextField
        label={t("newJob.description")}
        value={form.description}
        onChangeText={set("description")}
        maxLength={2000}
        multiline
        placeholder={t("newJob.descriptionPlaceholder")}
        error={fieldErrors.description}
      />

      <View style={styles.row}>
        <View style={styles.flex}>
          <TextField label={t("newJob.pay")} value={form.pay} onChangeText={set("pay")} keyboardType="number-pad" error={fieldErrors.pay} />
        </View>
        <View style={styles.flex}>
          <TextField label={t("newJob.slots")} value={form.slots} onChangeText={set("slots")} keyboardType="number-pad" error={fieldErrors.slots} />
        </View>
      </View>
      <View style={styles.chips}>
        {PAY_UNITS.map((u) => (
          <Chip key={u.code} label={t(u.label)} selected={form.payUnit === u.code} onPress={() => set("payUnit")(u.code)} />
        ))}
      </View>

      <TextField
        label={t("newJob.payNote")}
        value={form.payNote}
        onChangeText={set("payNote")}
        maxLength={80}
        placeholder={t("newJob.payNotePlaceholder")}
        error={fieldErrors.payNote}
      />

      <Text variant="label" color="inkMuted">
        {t("newJob.day")}
      </Text>
      <View style={styles.chips}>
        {DAYS.map((d) => (
          <Chip key={d.offset} label={t(d.label)} selected={form.dayOffset === d.offset} onPress={() => set("dayOffset")(d.offset)} />
        ))}
      </View>
      <View style={styles.row}>
        <View style={styles.flex}>
          <TextField
            label={t("newJob.startTime")}
            value={form.startTime}
            onChangeText={set("startTime")}
            placeholder="09:30"
            keyboardType="numbers-and-punctuation"
            maxLength={5}
            error={fieldErrors.startTime}
          />
        </View>
        <View style={styles.flex}>
          <TextField label={t("newJob.hours")} value={form.hours} onChangeText={set("hours")} keyboardType="decimal-pad" error={fieldErrors.hours} />
        </View>
      </View>

      <Card>
        <Text variant="label" color="inkMuted">
          {t("newJob.mapPin")}
        </Text>
        <Text variant="body">
          {pin ? `${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}` : t("newJob.notPinned")}
        </Text>
        <Text variant="caption" color="inkMuted">
          {t("newJob.pinHelp")}
        </Text>
        {fieldErrors.pin ? (
          <Text variant="caption" color="coralInk" role="alert">
            {fieldErrors.pin}
          </Text>
        ) : null}
        <View style={styles.row}>
          <View style={styles.flex}>
            <Button title={t("newJob.pinMe")} variant="secondary" loading={pinning} onPress={() => void repin()} />
          </View>
          <View style={styles.flex}>
            <Button title={t("newJob.checkMaps")} variant="ghost" disabled={!pin} onPress={openPinInMaps} />
          </View>
        </View>
      </Card>

      <TextField label={t("newJob.area")} value={form.areaLabel} onChangeText={set("areaLabel")} maxLength={60} error={fieldErrors.areaLabel} />
      <TextField
        label={t("newJob.address")}
        value={form.address}
        onChangeText={set("address")}
        maxLength={300}
        multiline
        hint={t("newJob.addressHint")}
        error={fieldErrors.address}
      />

      {error ? (
        <Card>
          <Text variant="caption" color="coralInk" role="alert">
            {error}
          </Text>
        </Card>
      ) : null}
      <Button
        title={t("newJob.publish")}
        variant="accent"
        block
        loading={post.isPending}
        onPress={() => {
          setError(null);
          if (validate()) post.mutate();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  row: { flexDirection: "row", gap: spacing.sm },
  flex: { flex: 1 },
});
