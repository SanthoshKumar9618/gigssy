import { Link } from "react-router";
import { DownloadButton } from "./DownloadButton";
import { Faq, type Question } from "./Faq";
import { HowItWorks } from "./HowItWorks";
import { CategoryList, PlanList } from "./LiveData";
import { freeDaysText, usePublicMeta } from "./meta";
import { playStoreUrl } from "./playStore";

/** A picture of a gig, not a real one: it says "Example" in the page itself. */
function ExampleGig() {
  return (
    <figure className="ps-gig">
      <figcaption>Example</figcaption>
      <div className="ps-ticket">
        <div className="ps-ticket-main">
          <p className="ps-ticket-title">Help moving a sofa</p>
          <p>Today, 4 pm to 6 pm</p>
          <p>1.2 km away</p>
          <p className="ps-ticket-check">ID checked</p>
        </div>
        <div className="ps-ticket-stub">₹600</div>
      </div>
    </figure>
  );
}

const SAFETY = [
  ["ID check first", "Everyone passes an ID check before they post or apply."],
  ["Your number stays private", "Phone numbers open only after a worker is accepted."],
  ["Ratings after a gig", "Both sides can rate each other."],
  ["Report and block", "Report a problem or block anyone in the app."],
] as const;

export function HomePage() {
  const freeDays = usePublicMeta().data?.freeDays ?? null;
  const questions: Question[] = [
    {
      q: "Is Gigssy free for clients?",
      a: "Posting a gig is free. You can pay to boost a gig so more workers see it, but you don't have to.",
    },
    {
      q: "Do workers need to pay?",
      a: `You need a plan to apply. ${
        freeDays === null ? "" : `New accounts start with ${freeDaysText(freeDays)}. `
      }Looking at gigs is free.`,
    },
    {
      q: "How do I pay the worker?",
      a: "You pay the worker directly, as you both agreed. Gigssy does not hold this money.",
    },
    {
      q: "Why do you check my ID?",
      a: "So people know that a real person is behind each account. You must be 18 or older.",
    },
    { q: "Where does Gigssy work?", a: "Across India. The gigs you see depend on where you are." },
  ];

  return (
    <>
      <section className="ps-hero">
        <div className="ps-wrap ps-hero-row">
          <div>
            <h1>
              <span>Get help today.</span> <span>Find work today.</span>
            </h1>
            <p className="ps-lead">
              Post a small job and choose a worker near you. Or find a gig nearby and start earning. Across India.
            </p>
            <div className="ps-actions">
              <DownloadButton />
              <Link to="/#how-it-works" className="ps-more">
                How it works
              </Link>
            </div>
          </div>
          <ExampleGig />
        </div>
      </section>

      <section id="how-it-works" className="ps-section ps-white" aria-labelledby="how-title">
        <div className="ps-wrap">
          <h2 id="how-title">How it works</h2>
          <HowItWorks />
        </div>
      </section>

      <section className="ps-section" aria-labelledby="categories-title">
        <div className="ps-wrap">
          <h2 id="categories-title">What do you need done?</h2>
          <CategoryList />
        </div>
      </section>

      <section className="ps-section ps-trust" aria-labelledby="safety-title">
        <div className="ps-wrap ps-split">
          <div>
            <h2 id="safety-title">Know who you are dealing with</h2>
            <Link to="/safety" className="ps-more">
              How we keep Gigssy safe
            </Link>
          </div>
          <dl className="ps-facts">
            {SAFETY.map(([title, text]) => (
              <div key={title}>
                <dt>{title}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="ps-section" aria-labelledby="plans-title">
        <div className="ps-wrap ps-split">
          <div>
            <h2 id="plans-title">Simple plans for workers</h2>
            <p>Looking at gigs is free. You need a plan to apply.</p>
            <Link to="/pricing" className="ps-more">
              See all plans
            </Link>
          </div>
          <PlanList />
        </div>
      </section>

      <section className="ps-section ps-white" aria-labelledby="faq-title">
        <div className="ps-wrap ps-split">
          <h2 id="faq-title">Questions</h2>
          <Faq items={questions} />
        </div>
      </section>

      <section className="ps-section ps-final" aria-labelledby="download-title">
        <div className="ps-wrap">
          <h2 id="download-title">Need a hand, or need work?</h2>
          {playStoreUrl() && <p>Get Gigssy and start today.</p>}
          <DownloadButton />
        </div>
      </section>
    </>
  );
}
