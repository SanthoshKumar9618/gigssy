import type { ReactNode } from "react";

/** One titled card on a user's or a gig's page. Wide tables inside go in a `table-scroll` div. */
export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="card section" aria-label={title}>
      <div className="section-head">
        <h2>{title}</h2>
        {aside && <span>{aside}</span>}
      </div>
      {children}
    </section>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  return <p className="muted-line">{children}</p>;
}
