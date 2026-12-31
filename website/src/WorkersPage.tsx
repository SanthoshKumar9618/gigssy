import { DownloadButton } from "./DownloadButton";
import { LinkText, useLanguage } from "./i18n";
import { CategoryList, PlanList } from "./LiveData";
import { TextSection } from "./TextSection";

export function WorkersPage() {
  const { t } = useLanguage();
  return (
    <>
      <div className="ps-banner">
        <div className="ps-wrap">
          <h1>{t("Find work near you, on the days you want")}</h1>
          <p className="ps-lead">
            {t(
              "See gigs near you with the pay and the time. Apply for the ones you like. The client pays you directly."
            )}
          </p>
          <DownloadButton />
        </div>
      </div>
      <div className="ps-wrap ps-page ps-page-wide">
        <TextSection id="skills" title="There is a place here for your skill">
          <CategoryList lines />
        </TextSection>
        <TextSection
          id="choose"
          title="You choose the work"
          ticks
          list={[
            "See the pay, the time and the distance before you apply.",
            "Look at gigs in a list or on a map.",
            "Get an alert when a gig is posted near your spot.",
            "Taking a break? Pause new-gig alerts for exams, travel or festivals.",
          ]}
        />
        <TextSection
          id="plan"
          title="What it costs"
          text={[
            "Looking at gigs is free. You need a plan only to apply.",
            "The client pays you directly. Gigssy takes no share of it.",
          ]}
        >
          <PlanList />
        </TextSection>
        <TextSection
          id="start"
          title="What you need to start"
          ticks
          list={[
            "You are 18 or older.",
            "You have an ID: Aadhaar, driving licence or voter ID.",
            "You have a photo for your profile.",
          ]}
        >
          <p>
            <LinkText text="We check your ID once. [See how we protect it]." to="/safety" />
          </p>
        </TextSection>
        <TextSection
          id="more"
          title="Get chosen more often"
          list={[
            "Write a short note when you apply. Say why you are right for this gig.",
            "Come on time, and say in the app that you have arrived.",
            "Good ratings help. Clients who give you 5 stars can invite you before others see their next gig.",
            "Can't go? Tell the client early. Missing two gigs in 30 days stops you from applying for 7 days.",
          ]}
        />
        <TextSection
          id="money"
          title="See what you earn"
          text={["The app shows your earnings by week and month, and you can set a goal for yourself."]}
        />
        <p>
          <LinkText text="More questions? See [Help]." to="/help" />
        </p>
      </div>
    </>
  );
}
