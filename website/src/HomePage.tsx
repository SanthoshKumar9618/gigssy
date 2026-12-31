import { useState } from "react";
import { Link } from "react-router";
import { findCities } from "./cities";
import { CityMap } from "./CityMap";
import { CitySearch } from "./CitySearch";
import { DownloadButton } from "./DownloadButton";
import { ExamplePhone } from "./ExamplePhone";
import { Faq, type Question } from "./Faq";
import { HowItWorks } from "./HowItWorks";
import { LANGUAGES, useLanguage } from "./i18n";
import { CategoryList, FreeDays, InviteFriend, PlanList } from "./LiveData";
import { usePublicMeta } from "./meta";
import { playStoreUrl } from "./playStore";
import { ShareButton } from "./ShareButton";
import { WhatIsGigssy, WhyGigssy } from "./WhatIsGigssy";

/** A picture of a gig, not a real one: it says "Example" in the page itself. */
function ExampleGig() {
  const { t } = useLanguage();
  return (
    <figure className="ps-gig">
      <figcaption>{t("Example")}</figcaption>
      <div className="ps-ticket">
        <div className="ps-ticket-main">
          <p className="ps-ticket-title">{t("Help moving a sofa")}</p>
          <p>{t("Today, 4 pm to 6 pm")}</p>
          <p>{t("{km} km away", { km: "1.2" })}</p>
          <p className="ps-ticket-check">{t("ID checked")}</p>
        </div>
        <div className="ps-ticket-stub">₹600</div>
      </div>
    </figure>
  );
}

function Hero() {
  const { t } = useLanguage();
  const [typed, setTyped] = useState("");
  const cities = usePublicMeta().data?.cities ?? [];
  const found = findCities(cities, typed);
  return (
    <section className="ps-hero">
      <div className="ps-wrap ps-hero-row">
        <div className="ps-hero-text">
          <h1>
            <span>{t("Get help today.")}</span> <span>{t("Find work today.")}</span>
          </h1>
          <p className="ps-lead">
            {t("Gigssy is the app that brings work and people together. Earn with your skills, or find the right person near you. Across India.")}
          </p>
          <div className="ps-actions">
            <DownloadButton />
            <Link to="/#what-is-gigssy" className="ps-more">
              {t("What is Gigssy?")}
            </Link>
          </div>
          {cities.length > 0 && (
            <CitySearch typed={typed} onType={setTyped} found={found} total={cities.length} allLink />
          )}
        </div>
        <div className="ps-hero-picture">
          {cities.length > 0 && <CityMap cities={cities} found={found} />}
          <ExampleGig />
        </div>
      </div>
    </section>
  );
}

const APP = [
  ["See gigs on a map or in a list", "Choose how far you will go and what kind of work you want."],
  ["Get alerts for new gigs", "Pick your spot and distance. Set quiet hours for the night."],
  ["Invite people you liked", "Gave a worker 5 stars? Invite them, and they see your next gig 30 minutes before others."],
  ["Need people fast?", "Boost a gig to mark it URGENT or reach workers further away. This is an optional paid extra."],
  ["Keep track of your money", "Workers can see what they earned and set a goal."],
] as const;

const SAFETY = [
  ["ID check first", "Everyone passes an ID check before they post or apply."],
  ["Your number stays private", "Phone numbers open only after a worker is accepted."],
  ["Ratings after a gig", "Both sides can rate each other."],
  ["Report and block", "Report a problem or block anyone in the app."],
] as const;

export function HomePage() {
  const { lang, setLang, t } = useLanguage();
  const questions: Question[] = [
    {
      q: "Is Gigssy free for clients?",
      a: t("Posting a gig is free. You can pay to boost a gig so more workers see it, but you don't have to."),
    },
    {
      q: "Do workers need to pay?",
      a: (
        <>
          {t("You need a plan to apply.")} <FreeDays /> {t("Looking at gigs is free.")}
        </>
      ),
    },
    {
      q: "How do I pay the worker?",
      a: t("You pay the worker directly, as you both agreed. Gigssy does not hold this money."),
    },
    {
      q: "Why do you check my ID?",
      a: t("So people know that a real person is behind each account. You must be 18 or older."),
    },
    { q: "Where does Gigssy work?", a: t("Across India. The gigs you see depend on where you are.") },
  ];

  return (
    <>
      <Hero />
      <WhatIsGigssy />
      <WhyGigssy />

      <section id="how-it-works" className="ps-section ps-white" aria-labelledby="how-title">
        <div className="ps-wrap">
          <h2 id="how-title">{t("How to use Gigssy")}</h2>
          <HowItWorks />
        </div>
      </section>

      <section className="ps-section" aria-labelledby="categories-title">
        <div className="ps-wrap">
          <h2 id="categories-title">{t("There is a place here for your skill")}</h2>
          <p className="ps-lead">{t("Find what you are good at, or the help you need.")}</p>
          <CategoryList lines />
        </div>
      </section>

      <section className="ps-section ps-white" aria-labelledby="app-title">
        <div className="ps-wrap ps-app-row">
          <ExamplePhone />
          <div>
            <h2 id="app-title">{t("One app for both sides")}</h2>
            <p className="ps-lead">{t("Hire someone today and take a gig tomorrow, with the same account.")}</p>
            <dl className="ps-facts">
              {APP.map(([title, text]) => (
                <div key={title}>
                  <dt>{t(title)}</dt>
                  <dd>{t(text)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      <section className="ps-section ps-languages" aria-labelledby="languages-title">
        <div className="ps-wrap">
          <h2 id="languages-title">{t("Use Gigssy in your language")}</h2>
          <p className="ps-lead">{t("Choose one to read this website in it. The app has the same four.")}</p>
          <div className="ps-language-choice">
            {LANGUAGES.map((l) => (
              <button key={l.code} type="button" lang={l.code} aria-pressed={l.code === lang} onClick={() => setLang(l.code)}>
                {l.name}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="ps-section ps-trust" aria-labelledby="safety-title">
        <div className="ps-wrap ps-split">
          <div>
            <h2 id="safety-title">{t("Know who you are dealing with")}</h2>
            <Link to="/safety" className="ps-more">
              {t("How we keep Gigssy safe")}
            </Link>
          </div>
          <dl className="ps-facts">
            {SAFETY.map(([title, text]) => (
              <div key={title}>
                <dt>{t(title)}</dt>
                <dd>{t(text)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="ps-section" aria-labelledby="plans-title">
        <div className="ps-wrap ps-split">
          <div>
            <h2 id="plans-title">{t("Simple plans for workers")}</h2>
            <p>{t("Looking at gigs is free. You need a plan to apply.")}</p>
            <Link to="/pricing" className="ps-more">
              {t("See all plans")}
            </Link>
          </div>
          <div>
            <PlanList />
            <InviteFriend />
          </div>
        </div>
      </section>

      <section className="ps-section ps-white" aria-labelledby="faq-title">
        <div className="ps-wrap ps-split">
          <h2 id="faq-title">{t("Questions")}</h2>
          <Faq items={questions} />
        </div>
      </section>

      <section className="ps-section ps-final" aria-labelledby="download-title">
        <div className="ps-wrap">
          <h2 id="download-title">{t("Your next step can start today.")}</h2>
          <p className="ps-lead">
            {t(playStoreUrl() ? "Get Gigssy and start today." : "Tell a friend who needs help, or needs work.")}
          </p>
          <div className="ps-actions">
            <DownloadButton />
            <ShareButton />
          </div>
        </div>
      </section>
    </>
  );
}
