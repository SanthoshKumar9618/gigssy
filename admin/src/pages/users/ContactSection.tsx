import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { gigssyWebApi } from "../../api/client";
import { Notice, type NoticeValue } from "../../components/Notice";
import { Muted, Section } from "../../components/Section";
import { ContactChangeRow, contactError } from "./ContactChange";

type Form = "email" | "phone_removed";

interface Props {
  user: { user_id: string; phone?: string | null; email?: string | null; kyc_status: string; status: string; roles: string[] };
  myId: string;
}

/** Admins only (A4): for somebody who lost both phone and email, or whose number is someone else's now. */
export function ContactSection({ user: u, myId }: Props) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Form | null>(null);
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const key = ["admin", "contact-changes", u.user_id];
  const changes = useQuery({ queryKey: key, queryFn: () => gigssyWebApi.listContactChanges({ userId: u.user_id }) });

  function done(n: NoticeValue) {
    setNotice(n);
    if (n.tone === "teal") setForm(null);
    void queryClient.invalidateQueries({ queryKey: ["admin", "contact-changes"] });
    void queryClient.invalidateQueries({ queryKey: ["admin", "user", u.user_id], exact: true });
    void queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
  }

  const staffAccount = u.roles.includes("admin") || u.roles.includes("reviewer");
  const mayAsk = u.status !== "deleted" && u.user_id !== myId && !staffAccount;

  return (
    <Section title="Phone and email changes">
      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}
      {changes.isError ? (
        <p role="alert" style={{ margin: 0 }}>{contactError(changes.error)}</p>
      ) : !changes.data ? (
        <Muted>Loading…</Muted>
      ) : changes.data.length === 0 ? (
        <Muted>None in the last 180 days.</Muted>
      ) : (
        <ul className="trail">
          {changes.data.map((c) => (
            <li key={c.change_id}>
              <ContactChangeRow change={c} myId={myId} onDone={done} />
            </li>
          ))}
        </ul>
      )}
      {staffAccount && <Muted>A staff account is only changed on the server.</Muted>}
      {mayAsk && (
        <>
          <Muted>
            People change these themselves in the app: Settings, Account. Help here only when they can&apos;t. A second admin has to approve.
          </Muted>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-outline"
              disabled={u.kyc_status !== "verified"}
              aria-expanded={form === "email"}
              onClick={() => setForm(form === "email" ? null : "email")}
            >
              Lost phone and email…
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={!u.phone || !u.email}
              aria-expanded={form === "phone_removed"}
              onClick={() => setForm(form === "phone_removed" ? null : "phone_removed")}
            >
              Number is someone else&apos;s…
            </button>
          </div>
          {u.kyc_status !== "verified" && <Muted>No approved ID check, so there is nothing to compare the person with.</Muted>}
          {u.phone && !u.email && <Muted>Without an email, removing the number would lock them out.</Muted>}
          {form && <AskForm key={form} form={form} userId={u.user_id} onDone={done} />}
        </>
      )}
    </Section>
  );
}

function AskForm({ form, userId, onDone }: { form: Form; userId: string; onDone: (n: NoticeValue) => void }) {
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [compared, setCompared] = useState(false);
  const byEmail = form === "email";
  const ask = useMutation({
    mutationFn: () =>
      byEmail
        ? gigssyWebApi.askNewEmail(userId, { email: email.trim(), reason: reason.trim(), id_compared: true })
        : gigssyWebApi.askPhoneRemoval(userId, reason.trim()),
    onSuccess: () => onDone({ tone: "teal", text: "Asked. Nothing changes until a different admin approves it." }),
    onError: (err) => onDone({ tone: "coral", text: contactError(err) }),
  });
  const valid = reason.trim().length >= 10 && (!byEmail || (compared && /^\S+@\S+\.\S+$/.test(email.trim())));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid && !ask.isPending) ask.mutate();
  }

  return (
    <form onSubmit={submit} aria-label={byEmail ? "Ask for a new email" : "Ask to remove the number"} style={{ display: "grid", gap: "0.6rem" }}>
      <Muted>
        {byEmail
          ? "They get a new email address here; the lost number and the password are taken off. Then they set a password with “Forgot password” and add their new number in the app, with a code."
          : "The number is taken off this account, which goes on with its email. The other person can then add the number with a code."}
      </Muted>
      {byEmail && (
        <label className="field-label">
          New email address
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} autoComplete="off" />
        </label>
      )}
      <label className="field-label">
        Why? (at least 10 characters, staff only)
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
      </label>
      {byEmail && (
        <label style={{ display: "flex", gap: "0.5rem", alignItems: "start" }}>
          <input type="checkbox" checked={compared} onChange={(e) => setCompared(e.target.checked)} />
          I compared this person, live, with the ID on their approved check.
        </label>
      )}
      <div>
        <button type="submit" className="btn btn-primary" disabled={!valid || ask.isPending}>
          {ask.isPending ? "Saving…" : "Ask a second admin"}
        </button>
      </div>
    </form>
  );
}
