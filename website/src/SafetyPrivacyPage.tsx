import { LinkText, useLanguage } from "./i18n";
import { TextSection } from "./TextSection";

/** Public safety page. The facts about ID photos and deletion must match PrivacyPage. */
export function SafetyPrivacyPage() {
  const { t } = useLanguage();
  return (
    <div className="ps-wrap ps-page">
      <h1>{t("Safety")}</h1>
      <p className="ps-lead">
        <LinkText
          text="Know who you are dealing with, before you share your number. In danger right now? Call [112]."
          to="tel:112"
        />
      </p>
      <TextSection
        id="id-check"
        title="ID check"
        text={[
          "Everyone passes an ID check before they post a gig or apply. You take a selfie and show an ID. A person on our team decides.",
          "The check tells us who someone is and that they are 18 or older. It does not look into their past, so please use your own judgement too.",
        ]}
      />
      <TextSection
        id="id-photos"
        title="Your ID stays protected"
        list={[
          "We never store your full Aadhaar number.",
          "On our team, only the people who check IDs can open your photos.",
          "We delete the photos 30 days after the decision.",
        ]}
      >
        <p>
          <LinkText text="The [Privacy policy] lists what we keep." to="/privacy" />
        </p>
      </TextSection>
      <TextSection
        id="number"
        title="Your number stays private"
        text={["Phone numbers are hidden in chat until a client accepts a worker and the worker opens the contact."]}
      />
      <TextSection
        id="ratings"
        title="Ratings after a gig"
        text={["When a gig is done, the client and the worker can rate each other."]}
      />
      <TextSection
        id="report"
        title="Report and block"
        list={[
          "Every gig, profile and chat has a Report button. Our team reviews reports.",
          "The person is not told who reported them.",
          "Block someone and you will not see each other's gigs or messages.",
        ]}
      />
      <TextSection id="data" title="Your data, your choice">
        <p>
          <LinkText
            text="You can download your data in the app. You can also [delete your account], and you have 7 days to change your mind."
            to="/delete-account"
          />
        </p>
      </TextSection>
    </div>
  );
}
