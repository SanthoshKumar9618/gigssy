import { useQuery } from "@tanstack/react-query";
import { Settings } from "lucide-react";
import { Link } from "react-router";
import { ApiError, gigssyWebApi } from "../api/client";
import { PageTitle } from "../components/PageTitle";
import { Section } from "../components/Section";
import { ruleGroups } from "./insights/logic";

/** Redesign 6.10: the rules in force. Read-only: the app and the terms promise the same numbers. */
export function SettingsPage() {
  const rules = useQuery({ queryKey: ["admin", "rules"], queryFn: () => gigssyWebApi.getRules() });

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <PageTitle icon={Settings} title="Settings">
        The rules the whole platform follows now. They can&apos;t be changed here: the app and the terms of use tell people the same
        numbers, so a developer changes them together, in a new version.
      </PageTitle>
      {rules.isError ? (
        <p role="alert" className="card" style={{ margin: 0 }}>
          {rules.error instanceof ApiError ? `${rules.error.code}: ${rules.error.message}` : "Can't reach the Gigssy API."}
        </p>
      ) : !rules.data ? (
        <p className="card" style={{ margin: 0 }}>
          Loading the rules…
        </p>
      ) : (
        ruleGroups(rules.data).map((g) => (
          <Section key={g.title} title={g.title}>
            <div className="table-scroll">
              <table className="table" aria-label={g.title}>
                <tbody>
                  {g.rows.map((r) => (
                    <tr key={r.name}>
                      <th scope="row" style={{ textAlign: "left", textTransform: "none", letterSpacing: 0 }}>
                        <span style={{ color: "var(--color-ink)", fontSize: "0.875rem" }}>{r.name}</span>
                        <div className="split-row-sub" style={{ fontWeight: 400 }}>
                          {r.hint}
                        </div>
                      </th>
                      <td className="num mono">{r.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        ))
      )}
      <Section title="What you can change in the console">
        <p style={{ margin: 0 }}>
          <Link to="/admin/prices">Boost prices</Link> · <Link to="/admin/plan">Plans and GST</Link> ·{" "}
          <Link to="/admin/categories">Categories</Link> · <Link to="/admin/staff">Staff and roles</Link>
        </p>
      </Section>
    </div>
  );
}
