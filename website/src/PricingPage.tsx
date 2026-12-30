import { Link } from "react-router";
import { DownloadButton } from "./DownloadButton";
import { PlanList } from "./LiveData";

export function PricingPage() {
  return (
    <div className="ps-wrap ps-page">
      <h1>Plans and prices</h1>
      <p className="ps-lead">Looking at gigs is free. Workers need a plan to apply. Clients post for free.</p>

      <section aria-labelledby="worker-plans">
        <h2 id="worker-plans">Plans for workers</h2>
        <PlanList />
        <p>
          A plan is one payment and ends on its own date, unless you turn on auto-pay. If you pay early, the new days
          are added after the ones you have.
        </p>
      </section>

      <section aria-labelledby="free">
        <h2 id="free">What is free</h2>
        <ul className="ps-ticks">
          <li>Looking at gigs near you</li>
          <li>Opening the client&apos;s contact after you are accepted</li>
          <li>Posting a gig</li>
        </ul>
      </section>

      <section aria-labelledby="boost">
        <h2 id="boost">For clients: boost a gig</h2>
        <p>
          A boost is an optional paid extra. It shows your gig to more workers. You see the price in the app before
          you pay. A boost does not promise that anyone will apply.
        </p>
      </section>

      <p>
        Want to know when money comes back? Read <Link to="/refunds">Refunds</Link>.
      </p>
      <DownloadButton />
    </div>
  );
}
