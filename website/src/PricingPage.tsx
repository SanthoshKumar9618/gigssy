import { DownloadButton } from "./DownloadButton";
import { LinkText, useLanguage } from "./i18n";
import { PlanList } from "./LiveData";
import { TextSection } from "./TextSection";

export function PricingPage() {
  const { t } = useLanguage();
  return (
    <div className="ps-wrap ps-page">
      <h1>{t("Plans and prices")}</h1>
      <p className="ps-lead">
        {t("Looking at gigs is free. Workers need a plan to apply. Clients post for free.")}
      </p>
      <TextSection id="worker-plans" title="Plans for workers">
        <PlanList />
        <p>
          {t(
            "A plan is one payment and ends on its own date, unless you turn on auto-pay. If you pay early, the new days are added after the ones you have."
          )}
        </p>
      </TextSection>
      <TextSection
        id="free"
        title="What is free"
        ticks
        list={["Looking at gigs near you", "Opening the client's contact after you are accepted", "Posting a gig"]}
      />
      <TextSection
        id="boost"
        title="For clients: boost a gig"
        text={[
          "A boost is an optional paid extra. It shows your gig to more workers. You see the price in the app before you pay. A boost does not promise that anyone will apply.",
        ]}
      />
      <p>
        <LinkText text="Want to know when money comes back? Read [Refunds]." to="/refunds" />
      </p>
      <DownloadButton />
    </div>
  );
}
