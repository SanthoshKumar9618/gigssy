import { LegalDraftNote } from "./legal/LegalDraftNote";
import { SupportContact } from "./LiveData";

/** Only what the backend does today: payments/application/refunds.py, unlocks.py, boosts.py and
 * plan.py. Change this page together with those rules. */
export function RefundsPage() {
  return (
    <div className="ps-wrap ps-page">
      <h1>Refunds</h1>
      <LegalDraftNote />

      <section aria-labelledby="automatic">
        <h2 id="automatic">Money we send back automatically</h2>
        <ul>
          <li>You paid twice for the same thing.</li>
          <li>The amount we received was not the price you were shown.</li>
          <li>You paid for a boost, but it could not start because the gig had closed.</li>
        </ul>
        <p>You do not need to ask. The money goes back to the way you paid, and the app tells you when it is sent.</p>
      </section>

      <section aria-labelledby="other">
        <h2 id="other">Other refunds</h2>
        <p>
          Our team looks at these one by one. Two people on our team must agree before the money is sent. The refund
          can be for all or part of what you paid.
        </p>
      </section>

      <section aria-labelledby="plan">
        <h2 id="plan">What happens to your plan</h2>
        <ul>
          <li>If we refund a plan in full, its unused days end.</li>
          <li>Your free days and your other plans stay.</li>
          <li>If we refund a part, you keep the days.</li>
        </ul>
      </section>

      <section aria-labelledby="cancelled">
        <h2 id="cancelled">If a gig is cancelled</h2>
        <ul>
          <li>Opening a contact is free, so the worker has nothing to get back.</li>
          <li>If a boost was already running, its price is not sent back automatically.</li>
        </ul>
      </section>

      <section aria-labelledby="work">
        <h2 id="work">Pay for the work</h2>
        <p>
          The client pays the worker directly. Gigssy does not hold this money, so we cannot refund it. If something
          went wrong, report a problem with the gig in the app.
        </p>
      </section>

      <SupportContact />
    </div>
  );
}
