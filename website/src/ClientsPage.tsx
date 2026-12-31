import { DownloadButton } from "./DownloadButton";
import { LinkText, useLanguage } from "./i18n";
import { CategoryList } from "./LiveData";
import { TextSection } from "./TextSection";

export function ClientsPage() {
  const { t } = useLanguage();
  return (
    <>
      <div className="ps-banner">
        <div className="ps-wrap">
          <h1>{t("Find someone near you to help today")}</h1>
          <p className="ps-lead">
            {t(
              "Say what you need and what you will pay. Workers nearby apply, and you choose. Posting a gig is free."
            )}
          </p>
          <DownloadButton />
        </div>
      </div>
      <div className="ps-wrap ps-page ps-page-wide">
        <TextSection id="what" title="What you can ask for">
          <CategoryList />
        </TextSection>
        <TextSection
          id="choose"
          title="Choose with confidence"
          ticks
          list={[
            "Every worker who applies has passed our ID check.",
            "Look at ratings from past gigs, and compare the people who applied.",
            "Need more than one person? Say how many in one gig.",
            "Your phone number is hidden until you accept someone.",
          ]}
        />
        <TextSection
          id="day"
          title="On the day"
          ticks
          list={[
            "Agree on the details in chat.",
            "The worker can tell you in the app when they arrive.",
            "Pay the worker directly, as you both agreed.",
            "Rate each other when the gig is done.",
          ]}
        >
          <p>
            {t(
              "If a worker does not come, tell us in the app. A worker who misses two gigs in 30 days can't apply for 7 days."
            )}
          </p>
        </TextSection>
        <TextSection
          id="again"
          title="Found someone good?"
          text={[
            "Give them 5 stars and they join your favourites. Invite them to your next gig, and they see it 30 minutes before everyone else.",
          ]}
        />
        <TextSection
          id="write"
          title="Tips for a good gig post"
          list={[
            "Say exactly what needs to be done: “Carry a sofa down two floors”, not “Need help”.",
            "Give the start time and how long it will take.",
            "Offer fair pay for the time and the effort.",
            "Say if the worker must bring tools.",
          ]}
        />
        <p>
          <LinkText text="Read about [Safety]." to="/safety" />
        </p>
      </div>
    </>
  );
}
