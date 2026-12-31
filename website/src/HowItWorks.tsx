import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { useLanguage, type Text } from "./i18n";
import { FreeDays } from "./LiveData";
import { usePublicMeta } from "./meta";

const TABS = [
  { id: "client", label: "I need help", to: "/for-clients", more: "More for clients" },
  { id: "worker", label: "I want work", to: "/for-workers", more: "More for workers" },
] as const;

export function HowItWorks() {
  const { t } = useLanguage();
  const [active, setActive] = useState(0);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const freeDays = usePublicMeta().data?.freeDays ?? null;

  const steps: Record<(typeof TABS)[number]["id"], Array<[Text, ReactNode]>> = {
    client: [
      ["Sign up", t("Get the app and pass the ID check. You do this once.")],
      ["Post your gig", t("Say what you need, when, and what you will pay.")],
      ["Choose a worker", t("People nearby apply. Look at their profile and ratings, then accept one.")],
      ["Get it done", t("Agree on the details in chat. Pay the worker directly.")],
      ["Rate", t("Tell others how it went.")],
    ],
    worker: [
      ["Sign up", t("Get the app and pass the ID check. You do this once.")],
      ["Find gigs near you", t("See the work, the area and the pay.")],
      ["Apply with a plan", freeDays === null ? t("You need a plan to apply.") : <FreeDays />],
      ["Get accepted", t("Open the client's contact for free.")],
      ["Do the gig", t("The client pays you directly. Then rate each other.")],
    ],
  };

  function onKeyDown(e: KeyboardEvent) {
    const next = { ArrowRight: active + 1, ArrowLeft: active - 1, Home: 0, End: TABS.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const index = (next + TABS.length) % TABS.length;
    setActive(index);
    buttons.current[index]?.focus();
  }

  return (
    <>
      <div className="ps-tabs" role="tablist" aria-label={t("How to use Gigssy")} onKeyDown={onKeyDown}>
        {TABS.map((tab, i) => (
          <button
            key={tab.id}
            ref={(el) => {
              buttons.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`tab-${tab.id}`}
            aria-controls={`panel-${tab.id}`}
            aria-selected={i === active}
            tabIndex={i === active ? 0 : -1}
            onClick={() => setActive(i)}
          >
            {t(tab.label)}
          </button>
        ))}
      </div>
      {TABS.map((tab, i) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`panel-${tab.id}`}
          aria-labelledby={`tab-${tab.id}`}
          hidden={i !== active}
          tabIndex={0}
        >
          <ol className="ps-steps">
            {steps[tab.id].map(([title, text]) => (
              <li key={title}>
                <h3>{t(title)}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
          <Link to={tab.to} className="ps-more">
            {t(tab.more)}
          </Link>
        </div>
      ))}
    </>
  );
}
