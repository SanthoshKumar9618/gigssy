import React, { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { friendlyMessage, isApiError, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useMeta } from "../../src/api/queries";
import { areaNameFor, preciseFix, useCurrentLocation } from "../../src/lib/location";
import { istDateKey, istIso, parseHhMm } from "../../src/lib/time";
import { spacing } from "../../src/theme/tokens";
import { Button, Card, Chip, ErrorState, LoadingState, Screen, Text, TextField } from "../../src/ui";

type PayUnit = "hour" | "half_day" | "day" | "fixed";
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

  const [category, setCategory] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [pay, setPay] = useState("");
  const [payUnit, setPayUnit] = useState<PayUnit>("fixed");
  const [slots, setSlots] = useState("1");
  const [dayOffset, setDayOffset] = useState(0);
  const [startTime, setStartTime] = useState("");
  const [hours, setHours] = useState("4");
  const [areaLabel, setAreaLabel] = useState("");
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Suggest the neighbourhood from GPS; the person can change it.
  useEffect(() => {
    if (loc.status !== "ready" || areaLabel) return;
    void areaNameFor(loc.coords).then((name) => name && setAreaLabel((cur) => cur || name));
  }, [loc, areaLabel]);

  const post = useMutation({
    mutationFn: async () => {
      const fix = await preciseFix().catch(() => (loc.status === "ready" ? loc.coords : null));
      if (!fix) throw new Error("NO_LOCATION");
      const start = parseHhMm(startTime)!;
      const day = istDateKey(dayOffset);
      const startsAt = istIso(day, start.h, start.m);
      const endsAt = new Date(new Date(startsAt).getTime() + Number(hours) * 3600_000).toISOString();
      return api.post("/v1/jobs", {
        idempotencyKey: submitKey.current,
        body: {
          category_code: category!,
          title: title.trim(),
          description: description.trim(),
          pay_amount_paise: Math.round(Number(pay) * 100),
          pay_unit: payUnit,
          slots: Number(slots),
          urgency: dayOffset === 0 ? "today" : "normal",
          starts_at: startsAt,
          ends_at: endsAt,
          lat: fix.lat,
          lng: fix.lng,
          area_label: areaLabel.trim(),
          address: address.trim(),
        },
      });
    },
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
      void queryClient.invalidateQueries({ queryKey: queryKeys.feedAll });
      router.replace(`/jobs/${created.job_id}`);
    },
    onError: (err) => {
      submitKey.current = makeIdempotencyKey(); // the server rejected it: a fixed form is a new post
      if (err instanceof Error && err.message === "NO_LOCATION") {
        setError("Couldn't get your location. Turn on GPS and try again.");
      } else if (isApiError(err, "KYC_REQUIRED")) {
        router.push("/(auth)/kyc");
      } else {
        setError(friendlyMessage(err));
      }
    },
  });

  function validate(): boolean {
    const e: Record<string, string> = {};
    if (!category) e.category = "Pick a category.";
    if (title.trim().length < 5) e.title = "At least 5 characters.";
    if (description.trim().length < 10) e.description = "Describe the work in at least 10 characters.";
    const payNum = Number(pay);
    if (!Number.isFinite(payNum) || payNum < 50) e.pay = "At least ₹50.";
    const slotNum = Number(slots);
    if (!Number.isInteger(slotNum) || slotNum < 1 || slotNum > 20) e.slots = "1 to 20.";
    const start = parseHhMm(startTime);
    if (!start) e.startTime = "Use 24-hour time, e.g. 09:30 or 18:00.";
    else if (new Date(istIso(istDateKey(dayOffset), start.h, start.m)).getTime() < Date.now()) {
      e.startTime = "That time has already passed.";
    }
    const h = Number(hours);
    if (!Number.isFinite(h) || h <= 0 || h > 24) e.hours = "1 to 24 hours.";
    if (areaLabel.trim().length < 2) e.areaLabel = "Name the area, e.g. Indiranagar.";
    if (address.trim().length < 5) e.address = "Enter the full address.";
    setFieldErrors(e);
    return Object.keys(e).length === 0;
  }

  if (loc.status === "loading" || meta.isPending) return <LoadingState label="Getting ready…" />;
  if (meta.isError) return <ErrorState message={friendlyMessage(meta.error)} onRetry={() => void meta.refetch()} />;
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
        The gig is pinned where you are now. Only the area name is public; the exact address
        is shown to the person you accept, after they unlock.
      </Text>

      <Text variant="label" color="inkMuted">
        Category
      </Text>
      <View style={styles.chips}>
        {meta.data.categories.map((c) => (
          <Chip key={c.code} label={c.name} selected={category === c.code} onPress={() => setCategory(c.code)} />
        ))}
      </View>
      {fieldErrors.category ? (
        <Text variant="caption" color="coralInk">
          {fieldErrors.category}
        </Text>
      ) : null}

      <TextField label="Gig title" value={title} onChangeText={setTitle} maxLength={120} placeholder="e.g. Registration desk staff" error={fieldErrors.title} />
      <TextField
        label="What needs doing"
        value={description}
        onChangeText={setDescription}
        maxLength={2000}
        multiline
        placeholder="Tasks, dress code, what to bring"
        error={fieldErrors.description}
      />

      <View style={styles.row}>
        <View style={styles.flex}>
          <TextField label="Pay (₹)" value={pay} onChangeText={setPay} keyboardType="number-pad" error={fieldErrors.pay} />
        </View>
        <View style={styles.flex}>
          <TextField label="People needed" value={slots} onChangeText={setSlots} keyboardType="number-pad" error={fieldErrors.slots} />
        </View>
      </View>
      <View style={styles.chips}>
        {PAY_UNITS.map((u) => (
          <Chip key={u.code} label={u.label} selected={payUnit === u.code} onPress={() => setPayUnit(u.code)} />
        ))}
      </View>

      <Text variant="label" color="inkMuted">
        Day
      </Text>
      <View style={styles.chips}>
        {DAYS.map((d) => (
          <Chip key={d.offset} label={d.label} selected={dayOffset === d.offset} onPress={() => setDayOffset(d.offset)} />
        ))}
      </View>
      <View style={styles.row}>
        <View style={styles.flex}>
          <TextField
            label="Start time"
            value={startTime}
            onChangeText={setStartTime}
            placeholder="09:30"
            keyboardType="numbers-and-punctuation"
            maxLength={5}
            error={fieldErrors.startTime}
          />
        </View>
        <View style={styles.flex}>
          <TextField label="Hours" value={hours} onChangeText={setHours} keyboardType="decimal-pad" error={fieldErrors.hours} />
        </View>
      </View>

      <TextField label="Area (shown publicly)" value={areaLabel} onChangeText={setAreaLabel} maxLength={60} error={fieldErrors.areaLabel} />
      <TextField
        label="Exact address (private)"
        value={address}
        onChangeText={setAddress}
        maxLength={300}
        multiline
        hint="Encrypted. Shown only to the person you accept, after they unlock."
        error={fieldErrors.address}
      />

      {error ? (
        <Card>
          <Text variant="caption" color="coralInk">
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
