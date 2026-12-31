import type { ReactNode } from "react";
import { useLanguage, type Text } from "./i18n";

export interface Question {
  q: Text;
  a: ReactNode;
}

export function Faq({ items }: { items: Question[] }) {
  const { t } = useLanguage();
  return (
    <div className="ps-faq">
      {items.map(({ q, a }) => (
        <details key={q}>
          <summary>{t(q)}</summary>
          <p>{a}</p>
        </details>
      ))}
    </div>
  );
}
