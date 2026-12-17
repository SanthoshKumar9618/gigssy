import React, { useState } from "react";
import { useRouter } from "expo-router";
import { friendlyMessage } from "../src/api/client";
import { useSaveProfile } from "../src/api/profile";
import { useMe, useMeta } from "../src/api/queries";
import { failedToLoad } from "../src/api/queryState";
import { AddressFields } from "../src/components/AddressFields";
import { CityPicker } from "../src/components/CityPicker";
import { SkillPicker } from "../src/components/ProfilePickers";
import { ProfilePhotoEditor } from "../src/components/ProfilePhotoEditor";
import { type Address, BIO_MAX, editableName, EMPTY_ADDRESS, nameProblem, pincodeProblem, tidyName } from "../src/lib/profile";
import { Button, ErrorState, LoadingState, Screen, Text, TextField } from "../src/ui";
import { useT } from "../src/i18n";

/** Edit photo, name, home city, bio and skills. The photo saves at once; the rest on "Save". */
export default function EditProfileScreen() {
  const router = useRouter();
  const { t } = useT();
  const me = useMe();
  const meta = useMeta();
  const save = useSaveProfile();

  const [name, setName] = useState<string | null>(null);
  const [city, setCity] = useState<string | null>(null);
  const [bio, setBio] = useState<string | null>(null);
  const [skills, setSkills] = useState<string[] | null>(null);
  const [address, setAddress] = useState<Address | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (me.isPending || meta.isPending) return <LoadingState label={t("edit.loading")} />;
  if (failedToLoad(me) || failedToLoad(meta)) {
    return (
      <ErrorState
        message={friendlyMessage(me.error ?? meta.error)}
        onRetry={() => {
          if (me.isError) void me.refetch();
          if (meta.isError) void meta.refetch();
        }}
      />
    );
  }

  const u = me.data;
  const nameValue = name ?? editableName(u.display_name);
  const cityValue = city ?? u.home_city_code ?? null;
  const bioValue = bio ?? u.bio ?? "";
  const skillsValue = skills ?? u.skills ?? [];
  const findsWork = u.roles.includes("freelancer");

  const submit = () => {
    setError(null);
    const problem = nameProblem(nameValue);
    setNameError(problem);
    if (problem) return;
    if (!cityValue) {
      setError(t("edit.pickCity"));
      return;
    }
    const pinProblem = address && pincodeProblem(address.pincode);
    if (pinProblem) {
      setError(pinProblem);
      return;
    }
    save.mutate(
      {
        displayName: tidyName(nameValue),
        cityCode: cityValue,
        bio: bioValue,
        skills: skills ?? undefined, // only when changed
        address: address ?? undefined,
      },
      {
        onSuccess: () => router.back(),
        onError: (err) => setError(friendlyMessage(err)),
      },
    );
  };

  return (
    <Screen scroll>
      <ProfilePhotoEditor name={u.display_name} url={u.avatar_url} />
      <TextField
        label={t("edit.name")}
        value={nameValue}
        onChangeText={(v) => {
          setName(v);
          setNameError(null);
        }}
        error={nameError}
        autoCapitalize="words"
        autoComplete="name"
        maxLength={80}
      />
      <CityPicker cities={meta.data.cities} value={cityValue} onChange={setCity} />
      <AddressFields value={address ?? { ...EMPTY_ADDRESS, ...u.address }} onChange={setAddress} />
      <TextField
        label={t("edit.about")}
        hint={t("edit.aboutHint", { n: bioValue.length, max: BIO_MAX })}
        value={bioValue}
        onChangeText={setBio}
        multiline
        maxLength={BIO_MAX}
      />
      {findsWork ? <SkillPicker categories={meta.data.categories} value={skillsValue} onChange={setSkills} /> : null}
      {error ? (
        <Text variant="caption" color="coralInk" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <Button title={t("edit.save")} variant="accent" block loading={save.isPending} onPress={submit} />
    </Screen>
  );
}
