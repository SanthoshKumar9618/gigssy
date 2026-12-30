import { useRef, useState, type KeyboardEvent } from "react";
import { freeDaysText, usePublicMeta } from "./meta";

const TABS = [
  { id: "client", label: "I need help" },
  { id: "worker", label: "I want work" },
] as const;

export function HowItWorks() {
  const [active, setActive] = useState(0);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const freeDays = usePublicMeta().data?.freeDays ?? null;

  const steps: Record<(typeof TABS)[number]["id"], Array<[string, string]>> = {
    client: [
      ["Post your gig", "Say what you need, when, and what you will pay."],
      ["Workers apply", "Every worker who applies has passed our ID check."],
      ["Choose one", "Look at their profile and ratings."],
      ["Chat", "Agree on the details in the app."],
      ["Rate", "Tell others how it went."],
    ],
    worker: [
      ["Verify your ID", "Do it once in the app."],
      ["Find gigs near you", "See the work, the area and the pay."],
      [
        "Apply with a plan",
        freeDays === null ? "You need a plan to apply." : `New accounts start with ${freeDaysText(freeDays)}.`,
      ],
      ["Get accepted", "Open the client's contact for free."],
      ["Rate", "Do the gig, then rate each other."],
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
      <div className="ps-tabs" role="tablist" aria-label="How it works for" onKeyDown={onKeyDown}>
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
            {tab.label}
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
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </>
  );
}
