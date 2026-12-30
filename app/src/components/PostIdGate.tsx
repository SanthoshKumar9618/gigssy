import React from "react";
import { type Href, useRouter } from "expo-router";
import { type StringKey, useT } from "../i18n";
import type { IdCheckState } from "../lib/idCheck";
import { rememberReturn } from "../lib/idReturn";
import { ShieldCheck } from "../ui/icons";
import { PermissionIntro } from "./PermissionIntro";

const WORDS: Record<Exclude<IdCheckState, null>, { title: StringKey; body: StringKey; action: StringKey }> = {
  none: { title: "idc.postTitle", body: "idc.postBody", action: "gate.kycAction" },
  in_review: { title: "gate.kycReviewTitle", body: "idc.postReviewBody", action: "gate.checkStatus" },
  rejected: { title: "idc.rejectedTitle", body: "idc.rejectedBody", action: "idc.seeWhy" },
};

/** Before the gig form, not after it: posting needs a verified ID. The form can still be written. */
export function PostIdGate({ state, invite, onWrite }: { state: Exclude<IdCheckState, null>; invite?: string; onWrite: () => void }) {
  const router = useRouter();
  const { t } = useT();
  const w = WORDS[state];
  return (
    <PermissionIntro
      Icon={ShieldCheck}
      tone={state === "none" ? "teal" : "amber"}
      title={t(w.title)}
      body={t(w.body)}
      points={[t("idc.point1"), t("idc.point2"), t("idc.point3")]}
      actionTitle={t(w.action)}
      onAction={() => {
        void rememberReturn(invite ? `/jobs/new?invite=${encodeURIComponent(invite)}` : "/jobs/new");
        router.push("/(auth)/kyc" as Href);
      }}
      laterTitle={t("idc.writeNow")}
      onLater={onWrite}
    />
  );
}
