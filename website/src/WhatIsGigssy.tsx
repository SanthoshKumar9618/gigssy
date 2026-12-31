import { Link } from "react-router";
import { useLanguage } from "./i18n";

const PEOPLE = [
  ["Students", "Study hard and earn your own money. Take a gig on a free day."],
  ["Workers", "Your work has value. Choose your gigs, and let your ratings speak for you."],
  ["Homemakers", "You cook, teach and manage every day. Now let those skills earn for you."],
  ["Job seekers", "Don't stop while you wait for the right job. Start with one gig."],
  ["Families", "You don't have to do it all alone. Find help near you and keep your time for what matters."],
  ["Shops and small businesses", "Big day ahead? Find extra hands nearby and keep growing."],
] as const;

/** For people who have never heard the name: why it exists, what it is, and that it is for them. */
export function WhatIsGigssy() {
  const { t } = useLanguage();
  return (
    <>
      <section id="what-is-gigssy" className="ps-section ps-what" aria-labelledby="what-title">
        <div className="ps-wrap">
          <h2 id="what-title">{t("What is Gigssy?")}</h2>
          <p className="ps-statement">{t("Everyone has a skill. Someone nearby needs it.")}</p>
          <p className="ps-meaning">
            {t(
              "Gigssy is the app that brings the two together. A gig is one piece of work, often done in a day. Take a gig and earn with what you can do. Post a gig and get your work done."
            )}
          </p>
        </div>
      </section>
      <section className="ps-section ps-white" aria-labelledby="people-title">
        <div className="ps-wrap">
          <h2 id="people-title">{t("Made for people who want to move ahead")}</h2>
          <dl className="ps-people">
            {PEOPLE.map(([who, line]) => (
              <div key={who}>
                <dt>{t(who)}</dt>
                <dd>{t(line)}</dd>
              </div>
            ))}
          </dl>
          <p>{t("For everyone aged 18 or older.")}</p>
        </div>
      </section>
    </>
  );
}

const SIDES = [
  {
    title: "You need help",
    reasons: [
      "Post once, and people near you can apply. No need to call around.",
      "You decide the time and the pay.",
      "You choose who comes. Every worker who applies has passed our ID check.",
      "Posting is free.",
    ],
    to: "/for-clients",
    more: "See what you can ask for",
  },
  {
    title: "You want work",
    reasons: [
      "Take only the gigs you like, on the days you want.",
      "See the pay, the time and the distance before you apply.",
      "The client pays you directly. Gigssy takes no share of it.",
      "Looking at gigs is free. You need a plan only to apply.",
    ],
    to: "/for-workers",
    more: "See how to start",
  },
] as const;

export function WhyGigssy() {
  const { t } = useLanguage();
  return (
    <section className="ps-section" aria-labelledby="why-title">
      <div className="ps-wrap">
        <h2 id="why-title">{t("Why Gigssy is for you")}</h2>
        <div className="ps-sides">
          {SIDES.map((side) => (
            <div key={side.title}>
              <h3>{t(side.title)}</h3>
              <ul className="ps-ticks">
                {side.reasons.map((reason) => (
                  <li key={reason}>{t(reason)}</li>
                ))}
              </ul>
              <Link to={side.to} className="ps-more">
                {t(side.more)}
              </Link>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
