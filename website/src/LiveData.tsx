import { formatPaise } from "./api/client";
import { freeDaysText, planLength, usePublicMeta } from "./meta";

function Loading({ what }: { what: string }) {
  return (
    <p className="ps-note" role="status">
      Loading {what}…
    </p>
  );
}

/** Gets `retry` from its list. Asking usePublicMeta() here would load again each time this shows. */
function Failed({ what, retry }: { what: string; retry: () => unknown }) {
  return (
    <div className="ps-note" role="alert">
      <p>We can&apos;t load {what} right now. Please try again.</p>
      <button type="button" className="ps-btn ps-btn-quiet" onClick={() => void retry()}>
        Try again
      </button>
    </div>
  );
}

export function CategoryList() {
  const { data, isPending, refetch } = usePublicMeta();
  if (isPending) return <Loading what="the list" />;
  if (!data) return <Failed what="the list" retry={refetch} />;
  if (data.categories.length === 0) return <p className="ps-note">Gig types will show here soon.</p>;
  return (
    <ul className="ps-categories">
      {data.categories.map((c) => (
        <li key={c.code}>{c.name}</li>
      ))}
    </ul>
  );
}

/** The worker plans with the prices the payment page will charge. */
export function PlanList() {
  const { data, isPending, refetch } = usePublicMeta();
  if (isPending) return <Loading what="the plans" />;
  if (!data) return <Failed what="the plans" retry={refetch} />;
  return (
    <div className="ps-plans">
      {data.freeDays !== null && (
        <p className="ps-free">New accounts start with {freeDaysText(data.freeDays)}.</p>
      )}
      {data.plans.length === 0 ? (
        <p className="ps-note">Plans will show here soon.</p>
      ) : (
        <>
          <ul>
            {data.plans.map((p) => (
              <li key={p.code}>
                <span className="ps-plan-length">
                  {planLength(p.days)}
                  <small>{p.days} days</small>
                </span>
                <strong>{formatPaise(p.pricePaise)}</strong>
              </li>
            ))}
          </ul>
          {data.gstIncluded && <p className="ps-small">Prices include GST.</p>}
        </>
      )}
    </div>
  );
}

/** Only what the API sends. Nothing set up yet = nothing shown. */
export function SupportContact() {
  const { data, isPending, refetch } = usePublicMeta();
  if (isPending) return <Loading what="our contact details" />;
  if (!data) return <Failed what="our contact details" retry={refetch} />;
  const { email, phone, replyHours } = data.support;
  if (!email && !phone) return null;
  return (
    <section className="ps-contact" aria-labelledby="contact">
      <h2 id="contact">Contact us</h2>
      <ul>
        {email && (
          <li>
            Email <a href={`mailto:${email}`}>{email}</a>
          </li>
        )}
        {phone && (
          <li>
            Phone <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>{phone}</a>
          </li>
        )}
      </ul>
      {replyHours !== null && (
        <p>
          We aim to reply within {replyHours} {replyHours === 1 ? "hour" : "hours"}.
        </p>
      )}
    </section>
  );
}
