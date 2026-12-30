import type { ReactNode } from "react";

export interface Question {
  q: string;
  a: ReactNode;
}

export function Faq({ items }: { items: Question[] }) {
  return (
    <div className="ps-faq">
      {items.map(({ q, a }) => (
        <details key={q}>
          <summary>{q}</summary>
          <p>{a}</p>
        </details>
      ))}
    </div>
  );
}
