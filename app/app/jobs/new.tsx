import React, { useEffect, useRef, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Stack, useRouter } from "expo-router";
import { BackHandler, Pressable, StyleSheet, View } from "react-native";
import { ApiError, friendlyMessage, isApiError, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useMeta } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import { placeFor, useCurrentLocation, type Coords } from "../../src/lib/location";
import { formatRupeesFromPaise, payUnitLabel } from "../../src/lib/format";
import {
  POST_STEPS,
  buildPostJobBody,
  firstStepWithError,
  fullAddress,
  stepErrors,
  stepSlots,
  validatePostJob,
  type PayUnit,
  type PostJobErrors,
  type PostJobForm,
} from "../../src/lib/postJob";
import { AppHeader } from "../../src/components/AppHeader";
import { CategorySelect } from "../../src/components/CategorySelect";
import { PlaceCard } from "../../src/components/PlacePicker";
import { HoursField, TimeField } from "../../src/components/WhenFields";
import { formatTime, suggestedStart } from "../../src/lib/time";
import { colors, radii, shadows, spacing } from "../../src/theme/tokens";
import { Lock, Minus, Plus } from "../../src/ui/icons";
import { Button, Card, Chip, ErrorState, LoadingState, Screen, Text, TextField, TextLink } from "../../src/ui";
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

const STEP_TITLE: StringKey[] = ["newJob.stepWhat", "newJob.stepWhere", "newJob.stepCheck"];
const NEXT_LABEL: StringKey[] = ["newJob.nextWhere", "newJob.nextCheck", "newJob.publish"];

/**
 * Post a gig. U4 (11 Dec 2026): three steps (what · when and where · check and post) instead
 * of one long form; the main button stays in a bottom bar with the privacy promise.
 */
export default function PostGigScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState(1);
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
    mapAddress: "",
  });
  const set = <K extends keyof PostJobForm>(key: K) => (value: PostJobForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setFieldErrors((e) => (e[key] ? { ...e, [key]: undefined } : e)); // fixed: the red goes away
  };
  // The gig's map pin: starts at the phone's position; the map or a fresh GPS fix moves it.
  const [pin, setPin] = useState<Coords | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<PostJobErrors>({});

  useEffect(() => {
    if (loc.status === "ready") setPin((cur) => cur ?? loc.coords);
  }, [loc]);

  // The pin names the area (until the person types their own) and the address.
  const areaTyped = useRef(false);
  useEffect(() => {
    if (!pin) return;
    let stale = false; // the pin moved again: ignore the older answer
    void placeFor(pin).then(({ area, address }) => {
      if (stale) return;
      setForm((f) => ({ ...f, mapAddress: address, areaLabel: areaTyped.current ? f.areaLabel : (area ?? "") }));
      setFieldErrors((e) => ({ ...e, address: address ? undefined : e.address, areaLabel: area ? undefined : e.areaLabel }));
    });
    return () => {
      stale = true;
    };
  }, [pin]);

  function choosePlace(at: Coords) {
    setForm((f) => ({ ...f, mapAddress: "" })); // never keep the old pin's address
    setFieldErrors((e) => ({ ...e, pin: undefined }));
    setPin(at);
  }

  const post = useMutation({
    mutationFn: () => api.post("/v1/jobs", { idempotencyKey: submitKey.current, body: buildPostJobBody(form, pin!) }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
      void queryClient.invalidateQueries({ queryKey: queryKeys.feedAll });
      router.replace({ pathname: "/jobs/posted", params: { id: created.job_id, title: form.title.trim() } });
    },
    onError: (err) => {
      // S9: keep the key after a lost answer (no network, timeout, busy server): the gig may
      // already exist, and the same key gets it back instead of posting it twice. Only a real
      // rejection (the server said no) makes the next tap a new post.
      if (!(err instanceof ApiError && err.transient)) submitKey.current = makeIdempotencyKey();
      if (isApiError(err, "KYC_REQUIRED")) {
        router.push("/(auth)/kyc");
      } else {
        setError(friendlyMessage(err));
      }
    },
  });

  // Android back goes to the previous step instead of throwing the form away.
  useEffect(() => {
    if (step === 1) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setStep((s) => Math.max(1, s - 1));
      return true;
    });
    return () => sub.remove();
  }, [step]);

  function next() {
    setError(null);
    const all = validatePostJob(form, pin);
    if (step < POST_STEPS) {
      const mine = stepErrors(all, step);
      setFieldErrors(mine);
      if (Object.keys(mine).length === 0) setStep(step + 1);
      return;
    }
    // Last check before posting (e.g. a start time that passed while on the review step).
    const bad = firstStepWithError(all);
    setFieldErrors(all);
    if (bad) setStep(bad);
    else post.mutate();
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

  const slotsN = Number(form.slots) || 1;
  const categoryName = meta.data.categories.find((c) => c.code === form.category)?.name ?? "";
  const payPaise = Math.round(Number(form.pay) * 100);

  return (
    <View style={styles.fill}>
      {/* One back for this page: the arrow goes to the previous step, and leaves only from step 1. */}
      <Stack.Screen
        options={{
          header: () => (
            <AppHeader
              title={t("hdr.newJob")}
              onBack={() => (step > 1 ? !post.isPending && setStep(step - 1) : router.back())}
            />
          ),
        }}
      />
      <Screen scroll edges={[]}>
        <View style={styles.progressHead}>
          <Text variant="heading" accessibilityRole="header">
            {t(STEP_TITLE[step - 1])}
          </Text>
          <Text variant="caption" color="inkMuted">
            {t("newJob.stepOf", { n: step, total: POST_STEPS })}
          </Text>
        </View>
        <View
          style={styles.progress}
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 1, max: POST_STEPS, now: step }}
        >
          {Array.from({ length: POST_STEPS }, (_, i) => (
            <View key={i} style={[styles.segment, i < step ? styles.segmentOn : null]} />
          ))}
        </View>

        {step === 1 ? (
          <>
            <Text variant="label" color="inkMuted">
              {t("newJob.category")}
            </Text>
            <CategorySelect
              categories={meta.data.categories}
              selected={form.category ? [form.category] : []}
              onPick={set("category")}
              error={fieldErrors.category}
            />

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

            <TextField label={t("newJob.pay")} value={form.pay} onChangeText={set("pay")} keyboardType="number-pad" error={fieldErrors.pay} />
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

            <View style={styles.stepperRow}>
              <Text variant="label" color="inkMuted" style={styles.flex}>
                {t("newJob.slots")}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("newJob.fewer")}
                disabled={slotsN <= 1}
                onPress={() => set("slots")(stepSlots(form.slots, -1))}
                style={[styles.stepBtn, slotsN <= 1 ? styles.stepBtnOff : null]}
              >
                <Minus color={colors.ink} size={18} />
              </Pressable>
              <Text variant="money" style={styles.stepValue} accessibilityLiveRegion="polite">
                {form.slots}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("newJob.more")}
                onPress={() => set("slots")(stepSlots(form.slots, 1))}
                style={styles.stepBtn}
              >
                <Plus color={colors.ink} size={18} />
              </Pressable>
            </View>
            {fieldErrors.slots ? (
              <Text variant="caption" color="coralInk" role="alert">
                {fieldErrors.slots}
              </Text>
            ) : null}
          </>
        ) : null}

        {step === 2 ? (
          <>
            <Text variant="label" color="inkMuted">
              {t("newJob.day")}
            </Text>
            <View style={styles.chips}>
              {DAYS.map((d) => (
                <Chip key={d.offset} label={t(d.label)} selected={form.dayOffset === d.offset} onPress={() => set("dayOffset")(d.offset)} />
              ))}
            </View>
            <TimeField
              value={form.startTime}
              onChange={set("startTime")}
              suggested={suggestedStart(form.dayOffset)}
              error={fieldErrors.startTime}
            />
            <HoursField value={form.hours} onChange={set("hours")} startTime={form.startTime} error={fieldErrors.hours} />

            <PlaceCard pin={pin} address={form.mapAddress} onPick={choosePlace} error={fieldErrors.pin} />

            {/* The pin already gives the address, so only what a map can't know is asked. */}
            <TextField
              label={form.mapAddress ? t("place.details") : t("newJob.address")}
              value={form.address}
              onChangeText={set("address")}
              maxLength={150}
              placeholder={t("place.detailsHint")}
              hint={t("newJob.addressHint")}
              error={fieldErrors.address}
            />
            <TextField
              label={t("newJob.area")}
              value={form.areaLabel}
              onChangeText={(v) => {
                areaTyped.current = true;
                set("areaLabel")(v);
              }}
              maxLength={60}
              error={fieldErrors.areaLabel}
            />
          </>
        ) : null}

        {step === 3 ? (
          <>
            <Card>
              <Text variant="label" color="inkMuted">
                {categoryName}
              </Text>
              <Text variant="heading">{form.title.trim()}</Text>
              <View style={styles.payRow}>
                <Text variant="moneyLarge">{formatRupeesFromPaise(payPaise)}</Text>
                <Text variant="caption" color="inkMuted">
                  {payUnitLabel(form.payUnit)}
                </Text>
              </View>
              {form.payNote.trim() ? (
                <Text variant="caption" color="inkMuted">
                  {form.payNote.trim()}
                </Text>
              ) : null}
              <Text variant="body">{t("newJob.reviewPeople", { n: form.slots })}</Text>
              <TextLinkButton title={t("newJob.edit")} onPress={() => setStep(1)} />
            </Card>
            <Card>
              <Text variant="body">
                {t(DAYS.find((d) => d.offset === form.dayOffset)!.label)} · {formatTime(form.startTime)} · {t("newJob.reviewHours", { n: form.hours })}
              </Text>
              <Text variant="body">{form.areaLabel.trim()}</Text>
              <Text variant="caption">{fullAddress(form)}</Text>
              <Text variant="caption" color="inkMuted">
                {t("newJob.addressHint")}
              </Text>
              <TextLinkButton title={t("newJob.edit")} onPress={() => setStep(2)} />
            </Card>
          </>
        ) : null}

        {error ? (
          <Card>
            <Text variant="caption" color="coralInk" role="alert">
              {error}
            </Text>
          </Card>
        ) : null}
      </Screen>

      <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, spacing.sm) + spacing.sm }]}>
        <View style={styles.barNote}>
          <Lock color={colors.inkMuted} size={14} />
          <Text variant="caption" color="inkMuted" style={styles.flex}>
            {t("newJob.privacyShort")}
          </Text>
        </View>
        <Button title={t(NEXT_LABEL[step - 1])} variant="accent" block loading={post.isPending} onPress={next} />
      </View>
    </View>
  );
}

/** A small "Edit" link on a review card. */
function TextLinkButton({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <View style={styles.editRow}>
      <TextLink title={title} onPress={onPress} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.paper },
  progressHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
  progress: { flexDirection: "row", gap: spacing.xs },
  segment: { flex: 1, height: 5, borderRadius: radii.pill, backgroundColor: colors.surfaceMuted },
  segmentOn: { backgroundColor: colors.amberDeep },
  stepperRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  stepBtn: {
    width: 48,
    height: 48,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  stepBtnOff: { opacity: 0.4 },
  stepValue: { minWidth: 32, textAlign: "center" },
  payRow: { flexDirection: "row", alignItems: "baseline", gap: spacing.xs },
  editRow: { alignItems: "flex-start" },
  bar: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm + 2,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.card,
    borderTopRightRadius: radii.card,
    ...shadows.card,
  },
  barNote: { flexDirection: "row", alignItems: "center", gap: spacing.xs + 2 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  flex: { flex: 1 },
});
