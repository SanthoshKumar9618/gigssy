import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { gigssyWebApi } from "../api/client";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { Section } from "../components/Section";
import { CodeForm, RecoveryCodes, ScanAndConfirm, secondStepError } from "../components/SecondStep";

type Doing = "codes" | "phone" | null;

/** A5: one's own authenticator app and recovery codes. */
export function SecondStepPage() {
  const step = useQuery({ queryKey: ["admin", "my-second-step"], queryFn: () => gigssyWebApi.getSecondStep() });
  const [doing, setDoing] = useState<Doing>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const fresh = useMutation({
    mutationFn: (code: string) => gigssyWebApi.newRecoveryCodes(code),
    onSuccess: (res) => setCodes(res.recovery_codes),
  });
  const move = useMutation({ mutationFn: (code: string) => gigssyWebApi.startSecondStep(code) });

  function open(what: Doing) {
    fresh.reset();
    move.reset();
    setNotice(null);
    setDoing(what);
  }
  function done() {
    setNotice({ tone: "teal", text: doing === "phone" ? "Your new phone is set up. The old one no longer works." : "The new recovery codes work now. The old ones don't." });
    setCodes(null);
    setDoing(null);
    void step.refetch();
  }

  const left = step.data?.recovery_codes_left ?? 0;
  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <PageTitle icon={ShieldCheck} title="My sign-in code">
        The code from your phone that you enter after your password.
      </PageTitle>
      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}
      <Section title={codes ? "Save your recovery codes" : doing === "phone" ? "Move to another phone" : doing === "codes" ? "New recovery codes" : "Now"}>
        {codes ? (
          <RecoveryCodes codes={codes} onDone={done} />
        ) : doing === "phone" && move.data ? (
          <ScanAndConfirm setup={move.data} onCodes={setCodes} />
        ) : doing ? (
          <>
            <p style={{ margin: 0 }}>
              {doing === "phone"
                ? "First a code from the phone you use now, or a recovery code. The old phone works until the new one is set up."
                : "First a code from your phone. The recovery codes you have now stop working."}
            </p>
            <CodeForm
              label="Code from the app, or a recovery code"
              button="Continue"
              busy={fresh.isPending || move.isPending}
              error={doing === "phone" ? move.error : fresh.error}
              onCode={(c) => (doing === "phone" ? move : fresh).mutate(c)}
            >
              <button type="button" className="btn btn-outline" onClick={() => open(null)}>
                Cancel
              </button>
            </CodeForm>
          </>
        ) : step.isError ? (
          <p role="alert">{secondStepError(step.error)}</p>
        ) : !step.data ? (
          <p className="muted-line">Loading…</p>
        ) : !step.data.set_up ? (
          <p style={{ margin: 0 }}>Not set up. The step is switched off on this server (only possible on a developer&apos;s computer).</p>
        ) : (
          <>
            <p style={{ margin: 0 }}>
              Your authenticator app is set up. You have {left} unused recovery {left === 1 ? "code" : "codes"}
              {left < 3 ? ". Make new ones before they run out." : "."}
            </p>
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
              <button type="button" className="btn btn-outline" onClick={() => open("codes")}>
                New recovery codes
              </button>
              <button type="button" className="btn btn-outline" onClick={() => open("phone")}>
                Move to another phone
              </button>
            </div>
          </>
        )}
      </Section>
    </div>
  );
}
