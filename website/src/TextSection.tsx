import type { ReactNode } from "react";
import { useLanguage, type Text } from "./i18n";

/** A heading with sentences, a list, or both. */
export function TextSection({
  id,
  title,
  text = [],
  list = [],
  ticks = false,
  children,
}: {
  id: string;
  title: Text;
  text?: Text[];
  list?: Text[];
  ticks?: boolean;
  children?: ReactNode;
}) {
  const { t } = useLanguage();
  return (
    <section aria-labelledby={id}>
      <h2 id={id}>{t(title)}</h2>
      {text.map((line) => (
        <p key={line}>{t(line)}</p>
      ))}
      {list.length > 0 && (
        <ul className={ticks ? "ps-ticks" : undefined}>
          {list.map((line) => (
            <li key={line}>{t(line)}</li>
          ))}
        </ul>
      )}
      {children}
    </section>
  );
}
