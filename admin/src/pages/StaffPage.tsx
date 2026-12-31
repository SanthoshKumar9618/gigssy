import { Fragment, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, UserCog } from "lucide-react";
import { Link } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Notice, type NoticeValue } from "../components/Notice";
import { PageTitle } from "../components/PageTitle";
import { StatusBadge } from "../components/StatusBadge";
import { noteValid } from "./safety/logic";
import { activeAgo, isAdminMember, PERMISSIONS } from "./staff/logic";
import { accountTone, day, describeQuery, label, when } from "./users/logic";

const KEY = ["admin", "staff"] as const;

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "Only admins can see and change staff.";
    return err.status === 409 ? `${err.message}.` : `${err.code}: ${err.message}`;
  }
  return "Can't reach the Gigssy API.";
}

interface Change {
  userId: string;
  name: string;
  on: boolean;
  reason: string;
}

/** Redesign 6.3: who can open the console, and what each role may do. */
export function StaffPage() {
  const { state } = useAuth();
  const me = state.status === "authenticated" ? state.me : null;
  const isAdmin = me?.roles.includes("admin") ?? false;
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<NoticeValue | null>(null);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<{ id: string; what: "remove" | "reset" } | null>(null);
  const toggle = (id: string, what: "remove" | "reset") => setOpen(open?.id === id && open.what === what ? null : { id, what });

  const staff = useQuery({ queryKey: KEY, queryFn: () => gigssyWebApi.listStaff(), enabled: isAdmin });

  const change = useMutation({
    mutationFn: (c: Change) => gigssyWebApi.setReviewer(c.userId, { on: c.on, reason: c.reason }),
    onSuccess: (res, c) => {
      setAdding(false);
      setOpen(null);
      setNotice({
        tone: "teal",
        text: !res.changed
          ? `Nothing to change: ${c.name} ${c.on ? "is already" : "is not"} a reviewer.`
          : c.on
            ? `${c.name} is a reviewer now. They sign in here with the same number and password as in the app.`
            : `${c.name} is no longer a reviewer. An open console stops working for them at once.`,
      });
      void queryClient.invalidateQueries({ queryKey: KEY });
    },
    onError: (err) => {
      setNotice({ tone: "coral", text: describeError(err) });
      void queryClient.invalidateQueries({ queryKey: KEY });
    },
  });

  const reset = useMutation({
    mutationFn: (r: { userId: string; name: string; reason: string }) => gigssyWebApi.resetSecondStep(r.userId, r.reason),
    onSuccess: (_, r) => {
      setOpen(null);
      setNotice({ tone: "teal", text: `${r.name} is signed out everywhere and sets up a new code at the next sign-in. Stay on the phone with them until it is done.` });
      void queryClient.invalidateQueries({ queryKey: KEY });
    },
    onError: (err) => setNotice({ tone: "coral", text: describeError(err) }),
  });

  const title = (
    <PageTitle icon={UserCog} title="Staff and roles">
      Who can open this console and what they can do. Every change is written to the audit log.
    </PageTitle>
  );
  if (!isAdmin) {
    return (
      <div style={{ display: "grid", gap: "1.25rem" }}>
        {title}
        <p role="alert" style={{ margin: 0 }}>
          Only admins can see and change staff.
        </p>
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        {title}
        <button type="button" className="btn btn-primary" aria-expanded={adding} onClick={() => setAdding(!adding)}>
          <Plus size={16} /> Add a reviewer
        </button>
      </div>

      {notice && <Notice value={notice} onClose={() => setNotice(null)} />}
      {adding && (
        <AddReviewer
          busy={change.isPending}
          onCancel={() => setAdding(false)}
          onAdd={(userId, name, reason) => change.mutate({ userId, name, on: true, reason })}
        />
      )}

      <div className="panel">
        {staff.isError ? (
          <p role="alert" className="panel-line">
            {describeError(staff.error)}
          </p>
        ) : staff.isLoading ? (
          <p className="panel-line">Loading staff…</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Role</th>
                  <th>Since</th>
                  <th>Last active</th>
                  <th>Sign-in code</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {staff.data?.map((m) => (
                  <Fragment key={m.user_id}>
                    <tr>
                      <td>
                        <Link to={`/admin/users/${m.user_id}`} style={{ fontWeight: 600 }}>
                          {m.display_name}
                        </Link>
                        {m.user_id === me?.user_id && " (you)"}
                        <div className="split-row-sub mono">{m.phone_masked}</div>
                      </td>
                      <td>
                        <StatusBadge label={isAdminMember(m) ? "admin" : "reviewer"} tone={isAdminMember(m) ? "amber" : "ink"} />{" "}
                        {m.status !== "active" && <StatusBadge label={label(m.status)} tone={accountTone(m.status)} />}
                      </td>
                      <td>{day(m.since)}</td>
                      <td className="mono" title={m.last_active ? when(m.last_active) : "No sign-in on record"}>
                        {activeAgo(m.last_active)}
                      </td>
                      <td>
                        {m.second_step_since ? (
                          <span title={when(m.second_step_since)}>Set up {day(m.second_step_since)}</span>
                        ) : (
                          <StatusBadge label="not set up" tone="amber" />
                        )}
                      </td>
                      <td className="num">
                        <Link to={`/admin/audit?by=${m.user_id}`}>What they did</Link>{" "}
                        {m.second_step_since && m.user_id !== me?.user_id && (
                          <button
                            type="button"
                            className="btn btn-outline"
                            aria-expanded={open?.id === m.user_id && open.what === "reset"}
                            aria-label={`Reset the code of ${m.display_name}`}
                            onClick={() => toggle(m.user_id, "reset")}
                          >
                            Reset code…
                          </button>
                        )}{" "}
                        {!isAdminMember(m) && (
                          <button
                            type="button"
                            className="btn btn-outline"
                            aria-expanded={open?.id === m.user_id && open.what === "remove"}
                            aria-label={`Remove ${m.display_name}`}
                            onClick={() => toggle(m.user_id, "remove")}
                          >
                            Remove…
                          </button>
                        )}
                      </td>
                    </tr>
                    {open?.id === m.user_id && (
                      <tr>
                        <td colSpan={6}>
                          {open.what === "remove" ? (
                            <ReasonForm
                              key="remove"
                              button="Remove as reviewer"
                              busy={change.isPending}
                              onSend={(reason) => change.mutate({ userId: m.user_id, name: m.display_name, on: false, reason })}
                            >
                              {m.display_name} keeps their normal account but can&apos;t open the console any more.
                            </ReasonForm>
                          ) : (
                            <ReasonForm
                              key="reset"
                              button="Reset the code"
                              busy={reset.isPending}
                              onSend={(reason) => reset.mutate({ userId: m.user_id, name: m.display_name, reason })}
                            >
                              Only when {m.display_name} has lost the phone and the recovery codes. See or call them first: somebody who
                              has their password could be asking. Until they set up a new code, the password alone lets a person do that.
                            </ReasonForm>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <section className="section">
        <div className="section-head">
          <h2>What each role can do</h2>
        </div>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Permission</th>
                <th>Reviewer</th>
                <th>Admin</th>
              </tr>
            </thead>
            <tbody>
              {PERMISSIONS.map((p) => (
                <tr key={p.what}>
                  <td>{p.what}</td>
                  <td>{p.reviewer ? "Yes" : "—"}</td>
                  <td>{p.admin ? "Yes" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <p className="muted-line">
        Admins are only made and removed on the server, with <code>python -m gigssy.staff_role</code>. That way nobody who gets into
        one admin&apos;s account can make more admins. The only admin who lost the phone and the recovery codes is helped there too, with{" "}
        <code>--reset-second-step</code>.
      </p>
    </div>
  );
}

function AddReviewer({
  busy,
  onAdd,
  onCancel,
}: {
  busy: boolean;
  onAdd: (userId: string, name: string, reason: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const [asked, setAsked] = useState("");
  const [userId, setUserId] = useState("");
  const [reason, setReason] = useState("");
  const query = describeQuery(text);
  const found = useQuery({
    queryKey: ["admin", "users", "add-staff", asked],
    queryFn: () => gigssyWebApi.searchUsers(asked, 10),
    enabled: asked !== "",
  });
  const people = found.data?.filter((u) => u.status === "active" && !u.roles.includes("reviewer") && !u.roles.includes("admin"));
  const chosen = people?.find((u) => u.user_id === userId);

  function search(e: FormEvent) {
    e.preventDefault();
    if (!query.ok) return;
    setUserId("");
    setAsked(text.trim());
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (chosen && noteValid(reason) && !busy) onAdd(chosen.user_id, chosen.display_name, reason.trim());
  }

  return (
    <section className="card section" aria-label="Add a reviewer">
      <div className="section-head">
        <h2>Add a reviewer</h2>
      </div>
      <p style={{ margin: 0 }}>
        They need a Gigssy account first: ask them to sign up in the app. A reviewer can open people&apos;s ID documents, so add only
        people you trust with them.
      </p>
      <form onSubmit={search} role="search" aria-label="Find the person" style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "end" }}>
        <label className="field-label" style={{ flex: "1 1 260px", maxWidth: 420 }}>
          Mobile number or name
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
        </label>
        <button type="submit" className="btn btn-outline" disabled={!query.ok}>
          Find
        </button>
      </form>
      {text.trim() !== "" && !query.ok && <p className="muted-line">{query.hint}</p>}
      {found.isError && <p role="alert">{describeError(found.error)}</p>}
      {found.isLoading && <p className="muted-line">Searching…</p>}
      {people?.length === 0 && (
        <p className="muted-line">Nobody to add. The account must exist, be active and not be staff already.</p>
      )}
      {!!people?.length && (
        <form onSubmit={submit} style={{ display: "grid", gap: "0.85rem" }}>
          <fieldset className="choice-cards" disabled={busy}>
            <legend>Who?</legend>
            {people.map((u) => (
              <label key={u.user_id}>
                <input type="radio" name="person" checked={userId === u.user_id} onChange={() => setUserId(u.user_id)} />
                <span>
                  <strong>{u.display_name}</strong>
                  <br />
                  <span className="mono">{u.phone ?? u.phone_masked}</span> · joined {day(u.created_at)}
                </span>
              </label>
            ))}
          </fieldset>
          <label className="field-label">
            Reason, for the audit log
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} disabled={busy} />
          </label>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <button type="submit" className="btn btn-primary" disabled={!chosen || !noteValid(reason) || busy}>
              {busy ? "Saving…" : chosen ? `Make ${chosen.display_name} a reviewer` : "Make reviewer"}
            </button>
            <button type="button" className="btn btn-outline" onClick={onCancel} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function ReasonForm({
  button,
  busy,
  onSend,
  children,
}: {
  button: string;
  busy: boolean;
  onSend: (reason: string) => void;
  children: ReactNode;
}) {
  const [reason, setReason] = useState("");
  return (
    <form
      style={{ display: "grid", gap: "0.75rem", maxWidth: 520 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (noteValid(reason) && !busy) onSend(reason.trim());
      }}
    >
      <p style={{ margin: 0 }}>{children}</p>
      <label className="field-label">
        Reason, for the audit log
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} disabled={busy} />
      </label>
      <button type="submit" className="btn btn-danger-outline" style={{ justifySelf: "start" }} disabled={!noteValid(reason) || busy}>
        {busy ? "Saving…" : button}
      </button>
    </form>
  );
}
