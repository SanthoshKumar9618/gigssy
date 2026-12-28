import { Link } from "react-router";

interface ListTabsProps<T extends string> {
  tabs: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  /** Rows in the open tab, e.g. "3" or "100+". The API sends one tab at a time, so only that one has it. */
  count?: string;
  onChange: (value: T) => void;
  /** Set when the list is narrowed to one person. */
  userId?: string;
  onShowEveryone: () => void;
}

/** The tabs on top of a staff list, and the "only about this person" filter. */
export function ListTabs<T extends string>({ tabs, value, count, onChange, userId, onShowEveryone }: ListTabsProps<T>) {
  return (
    <div className="tabs">
      {tabs.map((t) => (
        <button key={t.value} type="button" className="tab" aria-pressed={t.value === value} onClick={() => onChange(t.value)}>
          {t.label}
          {t.value === value && count !== undefined && (
            <span className="tab-count mono" aria-hidden>
              {count}
            </span>
          )}
        </button>
      ))}
      {userId && (
        <span className="tabs-person">
          Only about{" "}
          <Link to={`/admin/users/${encodeURIComponent(userId)}`} className="mono">
            {userId.slice(0, 8)}…
          </Link>{" "}
          <button type="button" className="btn btn-outline" onClick={onShowEveryone}>
            Show everyone
          </button>
        </span>
      )}
    </div>
  );
}
