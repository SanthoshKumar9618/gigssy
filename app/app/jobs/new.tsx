import React, { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type Href, Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Alert, BackHandler, StyleSheet, Switch, View } from "react-native";
import { ApiError, friendlyMessage, isApiError, makeIdempotencyKey } from "../../src/api/client";
import { api } from "../../src/api/instance";
import { queryKeys, useDrafts, useFavourites, useJob, useMeta } from "../../src/api/queries";
import { failedToLoad } from "../../src/api/queryState";
import type { Schemas } from "../../src/api/types";
import { addressAt } from "../../src/lib/addresses";
import { useCurrentLocation, type Coords, type Place } from "../../src/lib/location";
import { type Draft, draftBody, draftPin, formFromDraft, formFromOldGig, hasContent, postAgainHref } from "../../src/lib/drafts";
import { hasHeadStart, MAX_INVITES, parseInvites } from "../../src/lib/invites";
import { useIdCheck } from "../../src/lib/idCheck";
import { rememberReturn } from "../../src/lib/idReturn";
import { openAppSettings } from "../../src/lib/links";
import { makeUuid } from "../../src/lib/uuid";
import { formatRupeesFromPaise, formatStart, payUnitLabel } from "../../src/lib/format";
import {
  MAX_SLOTS,
  POST_DAYS,
  POST_STEPS,
  buildPostJobBody,
  emptyPostJob,
  firstStepWithError,
  fullAddress,
  startIso,
  stepErrors,
  stepSlots,
  validatePostJob,
  type PayUnit,
  type PostJobErrors,
  type PostJobForm,
} from "../../src/lib/postJob";
import { AppHeader } from "../../src/components/AppHeader";
import { CategoryIcon, categoryStyle } from "../../src/components/CategoryIcon";
import { CategoryTiles } from "../../src/components/CategoryTiles";
import { PermissionIntro } from "../../src/components/PermissionIntro";
import { PostIdGate } from "../../src/components/PostIdGate";
import { PlaceCard } from "../../src/components/PlacePicker";
import { HoursQuick, HoursStepper, TimeField } from "../../src/components/WhenFields";
import { CategoryRow, DetailChips, FilledJob, ReadyJobList } from "../../src/components/ReadyJobs";
import { ALL, detailGroups, type GigText, newGigHref, type ReadyJob, readyJobs, toggleDetail, wroteText } from "../../src/lib/readyJobs";
import { suggestedStart } from "../../src/lib/time";
import { colors, fonts, radii, spacing } from "../../src/theme/tokens";
import { ArrowRight, Bell, Check, Eye, Lock, MapPin } from "../../src/ui/icons";
import {
  BottomBar,
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  Segmented,
  Stepper,
  Text,
  TextField,
  TextLink,
  TicketDivider,
} from "../../src/ui";
import { type StringKey, useT } from "../../src/i18n";

const PAY_UNITS: { code: PayUnit; label: StringKey }[] = [
  { code: "fixed", label: "pay.fixed" },
  { code: "hour", label: "pay.hour" },
  { code: "half_day", label: "pay.halfDay" },
  { code: "day", label: "pay.day" },
];

const STEP_TITLE: StringKey[] = ["hdr.newJob", "newJob.stepWhere", "newJob.stepCheck"];
const NEXT_LABEL: StringKey[] = ["newJob.nextWhere", "newJob.nextCheck", "newJob.publish"];

/**
 * Post a gig. U4 (11 Dec 2026): three steps (what · when and where · check and post) instead
 * of one long form; the main button stays in a bottom bar with the privacy promise.
 * `?again=<gig>` fills it in from a gig posted before (2 Jan 2027).
 * `?category=<code>` comes from the tiles on My gigs; an unknown or closed code is ignored.
 * Ready-made jobs fill in the title and description in step 1 (2 Jan 2027).
 * Redesign step 4.7: tiles for the category, and the review looks like the ticket workers get.
 */
export default function PostGigScreen() {
  const router = useRouter();
  const { t } = useT();
  const { draft: draftId, invite, again, category } = useLocalSearchParams<{ draft?: string; invite?: string; again?: string; category?: string }>();
  const drafts = useDrafts(!!draftId);
  // The draft as it was opened; it leaves the list when the gig is posted. Not while an older
  // copy of the list is being replaced: it may miss what was just saved.
  const [opened, setOpened] = useState<Draft | null>(null);
  const found = drafts.isFetching ? undefined : drafts.data?.find((d) => d.draft_id === draftId);
  if (!opened && found) setOpened(found);

  const old = useJob(again);
  const meta = useMeta();

  // Posting needs a verified ID: say it before the form is filled in, not after. Decided once:
  // a form that is open is never taken away. A saved draft was written knowing this.
  const id = useIdCheck();
  const [formOpen, setFormOpen] = useState(!!draftId);
  if (!formOpen) {
    if (id.loading) return <LoadingState label={t("common.loading")} />;
    if (id.state) {
      const returnTo = again
        ? postAgainHref(again)
        : invite
          ? `/jobs/new?invite=${encodeURIComponent(invite)}`
          : category
            ? newGigHref(encodeURIComponent(category))
            : "/jobs/new";
      return <PostIdGate state={id.state} returnTo={returnTo} onWrite={() => setFormOpen(true)} />;
    }
    setFormOpen(true);
  }

  if (again) {
    // Only one's own gig comes with its address; anybody else's opens an empty form.
    if (old.data) return <PostForm draft={null} again={old.data.is_mine ? old.data : null} />;
    if (failedToLoad(old)) return <ErrorState message={friendlyMessage(old.error)} onRetry={() => void old.refetch()} retrying={old.isFetching} />;
    return <LoadingState label={t("common.loading")} />;
  }
  if (category && !draftId) {
    // Only the server knows which categories are open.
    if (failedToLoad(meta)) return <ErrorState message={friendlyMessage(meta.error)} onRetry={() => void meta.refetch()} retrying={meta.isFetching} />;
    if (!meta.data) return <LoadingState label={t("common.loading")} />;
    const open = meta.data.categories.some((c) => c.code === category);
    return <PostForm draft={null} category={open ? category : null} listOpen={category === ALL} />;
  }
  if (!draftId || opened) return <PostForm draft={opened} invite={invite} />;
  if (failedToLoad(drafts)) return <ErrorState message={friendlyMessage(drafts.error)} onRetry={() => void drafts.refetch()} retrying={drafts.isFetching} />;
  if (drafts.isPending || drafts.isFetching || found) return <LoadingState label={t("common.loading")} />;
  return (
    <EmptyState title={t("drafts.goneTitle")} message={t("drafts.goneBody")} actionTitle={t("posts.new")} onAction={() => router.replace("/jobs/new")} />
  );
}

interface PostFormProps {
  draft: Draft | null;
  invite?: string;
  again?: Schemas["JobDetailOut"] | null;
  /** Picked before the form opened. */
  category?: string | null;
  /** Opens with the full category list. */
  listOpen?: boolean;
}

function PostForm({ draft, invite, again, category: startCategory = null, listOpen = false }: PostFormProps) {
  const router = useRouter();
  const [step, setStep] = useState(draft?.step ?? 1);
  const [draftId] = useState(() => draft?.draft_id ?? makeUuid()); // saving twice is still one draft
  const { t } = useT();
  const queryClient = useQueryClient();
  const meta = useMeta();
  const { state: loc, retry: retryLocation } = useCurrentLocation();
  const submitKey = useRef(makeIdempotencyKey());

  const [form, setForm] = useState<PostJobForm>(() => (draft ? formFromDraft(draft.form) : again ? formFromOldGig(again) : { ...emptyPostJob, category: startCategory }));
  const set = <K extends keyof PostJobForm>(key: K) => (value: PostJobForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setFieldErrors((e) => (e[key] ? { ...e, [key]: undefined } : e)); // fixed: the red goes away
  };
  // How step 1 shows the title and description: the category's ready-made jobs to choose from,
  // the chosen job as a card, or the two boxes. Text that came with the form is in the boxes.
  const [textAs, setTextAs] = useState<"list" | "card" | "boxes">(form.title || form.description ? "boxes" : "list");
  const [filled, setFilled] = useState<GigText | null>(null); // what a ready-made job filled in
  const [changing, setChanging] = useState(false); // the category tiles are open again
  const jobs = readyJobs(form.category);
  const details = detailGroups(form.category);
  const picking = jobs.length > 0 && textAs === "list";
  // The gig's map pin: starts at the phone's position; the map or a fresh GPS fix moves it.
  const [pin, setPin] = useState<Coords | null>(() => (draft ? draftPin(draft.form) : again?.lat != null && again.lng != null ? { lat: again.lat, lng: again.lng } : null));
  const [boostNext, setBoostNext] = useState(false); // open the boost page once the gig is live
  // Favourites who see the gig first (6.8). Somebody who is no longer one drops out.
  const favourites = useFavourites();
  const [picked, setPicked] = useState<string[]>(() => draft?.form.invite ?? parseInvites(invite));
  const people = favourites.data ?? [];
  const invited = favourites.data ? picked.filter((id) => people.some((p) => p.user_id === id)) : picked;
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<PostJobErrors>({});

  useEffect(() => {
    if (loc.status === "ready") setPin((cur) => cur ?? loc.coords);
  }, [loc]);

  // The pin names the area (until the person types their own) and the address.
  const areaTyped = useRef(!!draft && !!form.areaLabel); // an old gig's area belongs to its pin
  const known = useRef<Place | null>(form.mapAddress ? { area: form.areaLabel || null, address: form.mapAddress } : null); // the picker already found this pin's address
  useEffect(() => {
    if (!pin) return;
    let stale = false; // the pin moved again: ignore the older answer
    void (known.current ? Promise.resolve(known.current) : addressAt(pin)).then(({ area, address }) => {
      if (stale) return;
      setForm((f) => ({ ...f, mapAddress: address, areaLabel: areaTyped.current ? f.areaLabel : (area ?? "") }));
      setFieldErrors((e) => ({ ...e, address: address ? undefined : e.address, areaLabel: area ? undefined : e.areaLabel }));
    });
    return () => {
      stale = true;
    };
  }, [pin]);

  function choosePlace(at: Coords, place?: Place) {
    known.current = place ?? null;
    setForm((f) => ({ ...f, mapAddress: "" })); // never keep the old pin's address
    setFieldErrors((e) => ({ ...e, pin: undefined }));
    setPin(at);
  }

  const putDraft = () => api.put("/v1/me/job-drafts/{draft_id}", { path: { draft_id: draftId }, body: draftBody(step, form, pin, new Date(), invited) });

  const post = useMutation({
    mutationFn: () => api.post("/v1/jobs", { idempotencyKey: submitKey.current, body: { ...buildPostJobBody(form, pin!), draft_id: draftId, invite: invited } }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
      void queryClient.invalidateQueries({ queryKey: queryKeys.feedAll });
      void queryClient.invalidateQueries({ queryKey: queryKeys.drafts }); // the server deleted it
      router.replace({ pathname: "/jobs/posted", params: { id: created.job_id, title: form.title.trim(), ...(created.public_from ? { publicFrom: created.public_from } : {}) } });
      if (boostNext && !created.public_from) router.push(`/boost/${created.job_id}`); // back from it shows "Your gig is live"
    },
    onError: (err) => {
      // S9: keep the key after a lost answer (no network, timeout, busy server): the gig may
      // already exist, and the same key gets it back instead of posting it twice. Only a real
      // rejection (the server said no) makes the next tap a new post.
      if (!(err instanceof ApiError && err.transient)) submitKey.current = makeIdempotencyKey();
      if (isApiError(err, "KYC_REQUIRED")) {
        // Keep what was written, also if the app is closed during the ID check. If saving fails,
        // the form is still open behind the ID page.
        void putDraft()
          .then(() => {
            void rememberReturn(`/jobs/new?draft=${draftId}`);
            return queryClient.invalidateQueries({ queryKey: queryKeys.drafts });
          })
          .catch(() => undefined);
        router.push("/(auth)/kyc");
      } else {
        setError(friendlyMessage(err));
      }
    },
  });

  const saveDraft = useMutation({
    mutationFn: putDraft,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.drafts });
      router.dismissTo("/jobs/drafts" as Href); // back to the list it was opened from, or a new one
    },
    onError: (err) => setError(friendlyMessage(err)),
  });

  // Android back goes to the previous step instead of throwing the form away. While the gig is
  // being posted it does nothing, like the arrow in the header.
  const posting = post.isPending || saveDraft.isPending;
  useEffect(() => {
    if (step === 1) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!posting) setStep((s) => Math.max(1, s - 1));
      return true;
    });
    return () => sub.remove();
  }, [step, posting]);

  function chooseDay(offset: number) {
    set("dayOffset")(offset);
    setFieldErrors((e) => ({ ...e, startTime: undefined })); // "already passed" was about the old day
  }

  function setText(text: GigText, from: GigText | null) {
    setForm((f) => ({ ...f, ...text }));
    setFilled(from);
    setFieldErrors((e) => ({ ...e, title: undefined, description: undefined }));
  }

  /** Runs `replace` at once, or asks first when the client's own words would be lost. */
  function replacing(replace: () => void, keep?: () => void) {
    if (!wroteText(form, filled, details.flat().map((k) => t(k)))) return replace();
    Alert.alert(t("ready.replaceTitle"), t("ready.replaceBody"), [
      { text: t("ready.keep"), style: "cancel", onPress: keep },
      { text: t("ready.replace"), style: "destructive", onPress: replace },
    ]);
  }

  function pickCategory(code: string) {
    setChanging(false);
    if (code === form.category) return;
    const keepText = () => {
      set("category")(code);
      setFilled(null);
      setTextAs("boxes");
    };
    // The first category takes nothing away, so text typed before it just stays.
    if (!form.category && (form.title.trim() || form.description.trim())) return keepText();
    replacing(() => {
      set("category")(code);
      setText({ title: "", description: "" }, null);
      setTextAs("list");
    }, keepText);
  }

  function pickJob(job: ReadyJob) {
    replacing(() => {
      const text = { title: t(job.title), description: t(job.description) };
      setText(text, text);
      setTextAs("card");
    });
  }

  /** Empty boxes; the client's own words, if there are any, are still in them. */
  function writeOwn() {
    if (!wroteText(form, filled, details.flat().map((k) => t(k)))) setText({ title: "", description: "" }, null);
    setTextAs("boxes");
  }

  function onSaveDraft() {
    setError(null);
    saveDraft.mutate();
  }

  function next() {
    setError(null);
    const all = validatePostJob(form, pin);
    if (step < POST_STEPS) {
      const mine = stepErrors(all, step);
      if (step === 1 && picking) {
        // The list is open, so the boxes that would show these errors are not.
        mine.title = t("ready.pick");
        delete mine.description;
        setChanging(false);
      }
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

  // A draft brings its own pin, so the phone's place isn't needed.
  if ((!pin && loc.status === "loading") || meta.isPending) return <LoadingState label={t("newJob.loading")} />;
  if (failedToLoad(meta)) return <ErrorState message={friendlyMessage(meta.error)} onRetry={() => void meta.refetch()} />;
  if (!pin && loc.status === "ask") {
    return (
      <PermissionIntro
        Icon={MapPin}
        tone="teal"
        title={t("askLoc.postTitle")}
        body={t("askLoc.postBody")}
        points={[t("askLoc.p1"), t("askLoc.postMove"), t("askLoc.p3")]}
        actionTitle={t("feed.allowLocation")}
        onAction={() => void retryLocation()}
      />
    );
  }
  if (!pin && loc.status === "denied" && !loc.canAskAgain) {
    // The phone won't ask again, so "Try again" could never work.
    return (
      <EmptyState
        title={t("feed.locationOffTitle")}
        message={t("newJob.needLocation")}
        actionTitle={t("feed.openSettings")}
        onAction={openAppSettings}
      />
    );
  }
  if (!pin && loc.status !== "ready") {
    return (
      <ErrorState
        message={t("newJob.needLocation")}
        onRetry={() => void retryLocation()}
      />
    );
  }

  const slotsN = Number(form.slots) || 1;
  // M6a: say who sees the address before it is typed. Also when the start is only planned.
  const addressOpen = meta.data.addressVisibleFrom != null;
  const category = meta.data.categories.find((c) => c.code === form.category);
  const starts = startIso(form, new Date());
  const payPaise = Math.round(Number(form.pay) * 100);
  const first = invited.length > 0 && hasHeadStart(starts); // the invited get their 30 minutes

  return (
    <View style={styles.fill}>
      {/* One back for this page: the arrow goes to the previous step, and leaves only from step 1. */}
      <Stack.Screen
        options={{
          header: () => (
            <AppHeader
              title={t(STEP_TITLE[step - 1])}
              right={
                <View style={styles.stepPill}>
                  <Text variant="label" color="amberInk" style={styles.stepText}>
                    {t("newJob.stepOf", { n: step, total: POST_STEPS })}
                  </Text>
                </View>
              }
              onBack={() => (step > 1 ? !posting && setStep(step - 1) : router.back())}
            />
          ),
        }}
      />
      <Screen scroll edges={[]}>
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
            {invited.length > 0 ? (
              <Text variant="caption" color="amberInk">
                {invited.length === 1 ? t("inv.goingOne") : t("inv.going", { n: invited.length })}
              </Text>
            ) : null}
            <Text variant="label" color="inkMuted">
              {t("newJob.stepWhat")}
            </Text>
            {category && !changing ? (
              <CategoryRow category={category} onChange={() => setChanging(true)} />
            ) : (
              <CategoryTiles
                categories={meta.data.categories}
                selected={form.category}
                onPick={pickCategory}
                startOpen={listOpen && !form.category}
                error={fieldErrors.category}
              />
            )}

            {picking ? (
              changing ? null : (
                <ReadyJobList jobs={jobs} onPick={pickJob} onOwn={writeOwn} error={fieldErrors.title} />
              )
            ) : (
              <>
                {jobs.length > 0 && textAs === "card" ? (
                  <FilledJob title={form.title} description={form.description} onEdit={() => setTextAs("boxes")} />
                ) : (
                  <>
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
                  </>
                )}
                {filled ? (
                  <DetailChips
                    groups={details}
                    description={form.description}
                    onToggle={(detail, group) => set("description")(toggleDetail(form.description, detail, group))}
                  />
                ) : null}
                {jobs.length > 0 ? (
                  <TextLinkButton title={t(filled ? "ready.another" : "ready.choose")} onPress={() => setTextAs("list")} />
                ) : null}
              </>
            )}

            <View style={styles.pair}>
              <View style={styles.half}>
                <TextField
                  label={t("newJob.pay")}
                  prefix="₹"
                  value={form.pay}
                  onChangeText={set("pay")}
                  keyboardType="number-pad"
                  error={fieldErrors.pay}
                />
              </View>
              <View style={styles.half}>
                <Stepper
                  label={t("newJob.slots")}
                  value={form.slots}
                  lessLabel={t("newJob.fewer")}
                  moreLabel={t("newJob.more")}
                  lessOff={slotsN <= 1}
                  moreOff={slotsN >= MAX_SLOTS}
                  onLess={() => set("slots")(stepSlots(form.slots, -1))}
                  onMore={() => set("slots")(stepSlots(form.slots, 1))}
                  error={fieldErrors.slots}
                />
              </View>
            </View>
            <Text variant="label" color="inkMuted">
              {t("newJob.payIs")}
            </Text>
            <Segmented
              label={t("newJob.payIs")}
              value={form.payUnit}
              options={PAY_UNITS.map((u) => ({ code: u.code, label: t(u.label) }))}
              onChange={set("payUnit")}
            />

            <TextField
              label={t("newJob.payNote")}
              value={form.payNote}
              onChangeText={set("payNote")}
              maxLength={80}
              placeholder={t("newJob.payNotePlaceholder")}
              error={fieldErrors.payNote}
            />

          </>
        ) : null}

        {step === 2 ? (
          <>
            <Text variant="label" color="inkMuted">
              {t("newJob.day")}
            </Text>
            <View style={styles.chips}>
              {POST_DAYS.map((d) => (
                <Chip key={d.offset} label={t(d.label)} selected={form.dayOffset === d.offset} onPress={() => chooseDay(d.offset)} />
              ))}
            </View>
            <View style={styles.pair}>
              <View style={styles.half}>
                <TimeField
                  value={form.startTime}
                  onChange={set("startTime")}
                  suggested={suggestedStart(form.dayOffset)}
                  error={fieldErrors.startTime}
                />
              </View>
              <View style={styles.half}>
                <HoursStepper value={form.hours} onChange={set("hours")} />
              </View>
            </View>
            <HoursQuick value={form.hours} onChange={set("hours")} startTime={form.startTime} error={fieldErrors.hours} />

            <PlaceCard pin={pin} address={form.mapAddress} onPick={choosePlace} error={fieldErrors.pin} />

            {/* The pin already gives the address, so only what a map can't know is asked. */}
            <TextField
              label={form.mapAddress ? t("place.details") : t(addressOpen ? "newJob.addressOpen" : "newJob.address")}
              value={form.address}
              onChangeText={set("address")}
              maxLength={150}
              placeholder={t("place.detailsHint")}
              hint={t(addressOpen ? "newJob.addressHintOpen" : "newJob.addressHint")}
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
            <Text variant="label" color="inkMuted">
              {t("newJob.workersSee")}
            </Text>
            <Card style={styles.ticket}>
              <View style={styles.ticketHead}>
                <CategoryIcon code={form.category ?? "other"} size="lg" />
                <View style={styles.flex}>
                  <Text variant="label" style={{ color: categoryStyle(form.category ?? "other").fg }}>
                    {category?.name}
                  </Text>
                  <Text variant="heading">{form.title.trim()}</Text>
                  <Text variant="caption" color="inkMuted">
                    {[form.areaLabel.trim(), starts && formatStart(starts), t("newJob.reviewHours", { n: form.hours })]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </View>
              </View>
              <Text variant="body">{form.description.trim()}</Text>
              <TicketDivider bleed={spacing.md + 2} />
              <View style={styles.payRow}>
                <View style={styles.pay}>
                  <Text variant="moneyLarge">{formatRupeesFromPaise(payPaise)}</Text>
                  <Text variant="caption" color="inkMuted">
                    {payUnitLabel(form.payUnit)}
                  </Text>
                </View>
                <Text variant="caption" color="amberInk" style={styles.strong}>
                  {t("newJob.reviewPeople", { n: form.slots })}
                </Text>
              </View>
              {form.payNote.trim() ? (
                <Text variant="caption" color="inkMuted">
                  {form.payNote.trim()}
                </Text>
              ) : null}
              <TextLinkButton title={t("newJob.edit")} onPress={() => setStep(1)} />
            </Card>

            <Card>
              <Fact icon={<Bell color={colors.ink} size={16} />} title={t("newJob.alerted")} body={t(first ? "inv.alertedLater" : "newJob.alertedBody")} />
              <Fact
                icon={addressOpen ? <Eye color={colors.tealInk} size={16} /> : <Lock color={colors.tealInk} size={16} />}
                title={t(addressOpen ? "newJob.addressOpen" : "newJob.address")}
                body={`${fullAddress(form)}\n${t(addressOpen ? "newJob.addressHintOpen" : "newJob.addressHint")}`}
              />
              <TextLinkButton title={t("newJob.edit")} onPress={() => setStep(2)} />
            </Card>

            {people.length > 0 ? (
              <Card>
                <Text variant="bodyStrong">{t("inv.title")}</Text>
                <Text variant="caption" color="inkMuted">
                  {t(hasHeadStart(starts) ? "inv.body" : "inv.soon")}
                </Text>
                <View style={styles.chips}>
                  {people.map((p) => {
                    const on = invited.includes(p.user_id);
                    return (
                      <Chip
                        key={p.user_id}
                        label={p.display_name}
                        selected={on}
                        onPress={() => {
                          if (posting) return;
                          if (on) setPicked(invited.filter((id) => id !== p.user_id));
                          else if (invited.length < MAX_INVITES) setPicked([...invited, p.user_id]);
                        }}
                      />
                    );
                  })}
                </View>
              </Card>
            ) : null}

            {/* A boost needs a gig everyone can see. */}
            {first ? null : (
              <Card style={styles.boost}>
                <View style={styles.flex}>
                  <Text variant="bodyStrong">{t("newJob.boostAfter")}</Text>
                  <Text variant="caption" color="inkMuted">
                    {t("newJob.boostAfterBody")}
                  </Text>
                </View>
                <Switch
                  accessibilityLabel={t("newJob.boostAfter")}
                  value={boostNext}
                  onValueChange={setBoostNext}
                  disabled={post.isPending}
                  trackColor={{ false: colors.borderStrong, true: colors.amber }}
                  thumbColor={colors.surface}
                />
              </Card>
            )}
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

      <BottomBar>
        {step === 1 ? (
          <View style={styles.barNote}>
            {addressOpen ? <Eye color={colors.teal} size={14} /> : <Lock color={colors.teal} size={14} />}
            <Text variant="caption" color="inkMuted" style={styles.flex}>
              {t(addressOpen ? "newJob.privacyShortOpen" : "newJob.privacyShort")}
            </Text>
          </View>
        ) : null}
        <Button
          title={t(NEXT_LABEL[step - 1])}
          block
          loading={post.isPending}
          disabled={posting}
          iconAfter={step < POST_STEPS ? <ArrowRight color={colors.onPrimary} size={18} /> : <Check color={colors.onPrimary} size={18} />}
          onPress={next}
        />
        {step === POST_STEPS ? (
          <Button title={t("newJob.saveDraft")} variant="secondary" block loading={saveDraft.isPending} disabled={posting} onPress={onSaveDraft} />
        ) : hasContent(form) ? (
          <View style={styles.saveRow}>
            <TextLink title={t("newJob.saveDraft")} color="inkMuted" disabled={posting} onPress={onSaveDraft} />
          </View>
        ) : null}
      </BottomBar>
    </View>
  );
}

/** One line of "what happens when you publish" on the review. */
function Fact({ icon, title, body }: { icon: React.ReactNode; title: string; body?: string }) {
  return (
    <View style={styles.fact}>
      <View style={styles.factIcon}>{icon}</View>
      <View style={styles.flex}>
        <Text variant="bodyStrong">{title}</Text>
        {body ? (
          <Text variant="caption" color="inkMuted">
            {body}
          </Text>
        ) : null}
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
  stepPill: { paddingHorizontal: 9, paddingVertical: spacing.xs, borderRadius: radii.pill, backgroundColor: colors.amberSoft },
  stepText: { fontFamily: fonts.sansBold, fontSize: 11 },
  progress: { flexDirection: "row", gap: spacing.xs },
  segment: { flex: 1, height: 5, borderRadius: radii.pill, backgroundColor: colors.surfaceMuted },
  segmentOn: { backgroundColor: colors.amberDeep },
  // Two fields side by side; under each other when the phone's text is large.
  pair: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm + 4 },
  half: { flexGrow: 1, flexBasis: 140 },
  ticket: { gap: spacing.sm + 4 },
  ticketHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4 },
  payRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  pay: { flexDirection: "row", alignItems: "baseline", gap: spacing.xs },
  strong: { fontFamily: fonts.sansBold },
  fact: { flexDirection: "row", gap: spacing.sm + 4, paddingVertical: spacing.xs },
  factIcon: { width: 32, height: 32, alignItems: "center", justifyContent: "center", borderRadius: 10, backgroundColor: colors.tealSoft },
  boost: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 4 },
  saveRow: { alignItems: "center" },
  editRow: { alignItems: "flex-start" },
  barNote: { flexDirection: "row", alignItems: "center", gap: spacing.xs + 2 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  flex: { flex: 1 },
});
