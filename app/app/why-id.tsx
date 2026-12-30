import React from "react";
import { type Href, Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useKycStatus } from "../src/api/queries";
import { PermissionIntro } from "../src/components/PermissionIntro";
import { useT } from "../src/i18n";
import { LoadingState } from "../src/ui";
import { ShieldCheck } from "../src/ui/icons";

/**
 * Why Gigssy checks IDs, before the ID page asks for anything (29 Dec 2026). Opened at the end of
 * sign-up (`first=1`) and from the reminder on the home pages. Somebody who already started goes
 * straight to the ID page, which shows their next step.
 */
export default function WhyIdScreen() {
  const router = useRouter();
  const { t } = useT();
  const first = useLocalSearchParams<{ first?: string }>().first === "1";
  const status = useKycStatus();
  const idPage = { pathname: "/(auth)/kyc", params: first ? { first: "1" } : {} } as Href;

  if (status.isLoading) return <LoadingState label={t("kyc.checking")} />;
  if (status.data && (status.data.status !== "none" || status.data.ended_reason)) return <Redirect href={idPage} />;

  const later = () => {
    if (first) router.replace("/allow-notifications" as Href); // the next sign-up step
    else if (router.canGoBack()) router.back();
    else router.replace("/(tabs)/feed");
  };
  return (
    <PermissionIntro
      Icon={ShieldCheck}
      tone="teal"
      title={t("why.title")}
      body={t("why.body")}
      points={[t("why.collect"), t("why.kept"), t("why.digilocker"), t("why.photos"), t("why.badge")]}
      actionTitle={t("gate.kycAction")}
      onAction={() => router.replace(idPage)}
      laterTitle={t("kyc.later")}
      onLater={later}
    />
  );
}
