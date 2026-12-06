import React, { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Linking, Platform, StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useMeta } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { areaNameFor, preciseFix, useCurrentLocation, type Coords } from "../../src/lib/location";
import {
  buildPostJobBody,
  validatePostJob,
  type PayUnit,
  type PostJobErrors,
  type PostJobForm,
} from "../../src/lib/postJob";
import { spacing } from "../../src/theme/tokens";
import { Button, Card, Chip, ErrorState, LoadingState, Screen, Text, TextField } from "../../src/ui";

const PAY_UNITS: { code: PayUnit; label: string }[] = [
  { code: "fixed", label: "Fixed" },
  { code: "hour", label: "Per hour" },
  { code: "half_day", label: "Half day" },
  { code: "day", label: "Per day" },
];
const DAYS = [
  { offset: 0, label: "Today" },
  { offset: 1, label: "Tomorrow" },
  { offset: 2, label: "Day after" },
];

export default function PostGigScreen() {
  const router = useRouter();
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
      setError("Couldn't get a GPS fix. Turn on GPS, step outside if you can, and try again.");
    } finally {
      setPinning(false);
    }
  }

  function openPinInMaps() {
    if (!pin) return;
    const url =
      Platform.OS === "ios"
        ? `http://maps.apple.com/?ll=${pin.lat},${pin.lng}`
        : `https://maps.google.com/?q=${pin.lat},${pin.lng}`;
    void Linking.openURL(url);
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

  if (loc.status === "loading" || meta.isPending) return <LoadingState label="Getting ready…" />;
  if (failedToLoad(meta)) return <ErrorState message={friendlyMessage(meta.error)} onRetry={() => void meta.refetch()} />;
  if (loc.status !== "ready") {
    return (
      <ErrorState
        message="Gigssy needs your location to pin the gig on the map. Allow location and try again."
        onRetry={() => void retryLocation()}
      />
    );
  }

  return (
    <Screen scroll>
      <Text variant="caption" color="inkMuted">
        Only the area name is public. The exact address and pin are shown to the person you
        accept, after they unlock.
      </Text>

      <Text variant="label" color="inkMuted">
        Category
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

      <TextField label="Gig title" value={form.title} onChangeText={set("title")} maxLength={120} placeholder="e.g. Registration desk staff" error={fieldErrors.title} />
      <TextField
        label="What needs doing"
        value={form.description}
        onChangeText={set("description")}
        maxLength={2000}
        multiline
        placeholder="Tasks, dress code, what to bring"
        error={fieldErrors.description}
      />

      <View style={styles.row}>
        <View style={styles.flex}>
          <TextField label="Pay (₹)" value={form.pay} onChangeText={set("pay")} keyboardType="number-pad" error={fieldErrors.pay} />
        </View>
        <View style={styles.flex}>
          <TextField label="People needed" value={form.slots} onChangeText={set("slots")} keyboardType="number-pad" error={fieldErrors.slots} />
        </View>
      </View>
      <View style={styles.chips}>
        {PAY_UNITS.map((u) => (
          <Chip key={u.code} label={u.label} selected={form.payUnit === u.code} onPress={() => set("payUnit")(u.code)} />
        ))}
      </View>

      <TextField
        label="Pay note (optional)"
        value={form.payNote}
        onChangeText={set("payNote")}
        maxLength={80}
        placeholder="e.g. + lunch, paid in cash"
        error={fieldErrors.payNote}
      />

      <Text variant="label" color="inkMuted">
        Day
      </Text>
      <View style={styles.chips}>
        {DAYS.map((d) => (
          <Chip key={d.offset} label={d.label} selected={form.dayOffset === d.offset} onPress={() => set("dayOffset")(d.offset)} />
        ))}
      </View>
      <View style={styles.row}>
        <View style={styles.flex}>
          <TextField
            label="Start time"
            value={form.startTime}
            onChangeText={set("startTime")}
            placeholder="09:30"
            keyboardType="numbers-and-punctuation"
            maxLength={5}
            error={fieldErrors.startTime}
          />
        </View>
        <View style={styles.flex}>
          <TextField label="Hours" value={form.hours} onChangeText={set("hours")} keyboardType="decimal-pad" error={fieldErrors.hours} />
        </View>
      </View>

      <Card>
        <Text variant="label" color="inkMuted">
          Map pin
        </Text>
        <Text variant="body">
          {pin ? `${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}` : "Not pinned yet"}
        </Text>
        <Text variant="caption" color="inkMuted">
          Stand at the gig's place and tap "Pin my exact spot". Workers navigate to this pin.
        </Text>
        {fieldErrors.pin ? (
          <Text variant="caption" color="coralInk" role="alert">
            {fieldErrors.pin}
          </Text>
        ) : null}
        <View style={styles.row}>
          <View style={styles.flex}>
            <Button title="Pin my exact spot" variant="secondary" loading={pinning} onPress={() => void repin()} />
          </View>
          <View style={styles.flex}>
            <Button title="Check in Maps" variant="ghost" disabled={!pin} onPress={openPinInMaps} />
          </View>
        </View>
      </Card>

      <TextField label="Area (shown publicly)" value={form.areaLabel} onChangeText={set("areaLabel")} maxLength={60} error={fieldErrors.areaLabel} />
      <TextField
        label="Exact address (private)"
        value={form.address}
        onChangeText={set("address")}
        maxLength={300}
        multiline
        hint="Encrypted. Shown only to the person you accept, after they unlock."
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
        title="Publish gig"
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
