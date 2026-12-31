import { formatPaise } from "./api/client";
import { CategoryIcon } from "./CategoryIcon";
import { CONTACT_EMAIL } from "./contact";
import { categoryText, useLanguage } from "./i18n";
import { planLength, usePublicMeta } from "./meta";

type What = "list" | "plans" | "cities";

export function Loading({ what }: { what: What }) {
  const { t } = useLanguage();
  return (
    <p className="ps-note" role="status">
      {t(`Loading the ${what}…`)}
    </p>
  );
}

/** Gets `retry` from its list. Asking usePublicMeta() here would load again each time this shows. */
export function Failed({ what, retry }: { what: What; retry: () => unknown }) {
  const { t } = useLanguage();
  return (
    <div className="ps-note" role="alert">
      <p>{t(`We can't load the ${what} right now. Please try again.`)}</p>
      <button type="button" className="ps-btn ps-btn-quiet" onClick={() => void retry()}>
        {t("Try again")}
      </button>
    </div>
  );
}

/** `lines` adds a sentence for the people who do this kind of work. */
export function CategoryList({ lines = false }: { lines?: boolean }) {
  const { lang, t } = useLanguage();
  const { data, isPending, refetch } = usePublicMeta();
  if (isPending) return <Loading what="list" />;
  if (!data) return <Failed what="list" retry={refetch} />;
  if (data.categories.length === 0) return <p className="ps-note">{t("Gig types will show here soon.")}</p>;
  return (
    <ul className={lines ? "ps-categories ps-categories-lines" : "ps-categories"}>
      {data.categories.map((c) => {
        const { name, line } = categoryText(lang, c);
        return (
          <li key={c.code}>
            <CategoryIcon code={c.code} />
            {lines && line ? (
              <div>
                <strong>{name}</strong>
                <p>{line}</p>
              </div>
            ) : (
              name
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** "6 months" from meta.ts, in the chosen language. */
function useLengths() {
  const { t } = useLanguage();
  return {
    plan(days: number) {
      const [n, unit] = planLength(days).split(" ");
      return t(`{n} ${unit}` as "{n} days" | "{n} month" | "{n} months" | "{n} year" | "{n} years", { n });
    },
    free: (days: number) => (days === 1 ? t("1 free day") : t("{n} free days", { n: days })),
  };
}

/** "New accounts start with 30 free days.", or nothing when the API sent no number. */
export function FreeDays() {
  const { t } = useLanguage();
  const { free } = useLengths();
  const days = usePublicMeta().data?.freeDays;
  return days ? <>{t("New accounts start with {days}.", { days: free(days) })}</> : null;
}

export function InviteFriend() {
  const { t } = useLanguage();
  const { free } = useLengths();
  const days = usePublicMeta().data?.inviteDays;
  if (!days) return null;
  return <p>{t("Invite a friend with your code. When their ID is approved, you both get {days}.", { days: free(days) })}</p>;
}

/** The worker plans with the prices the payment page will charge. */
export function PlanList() {
  const { t } = useLanguage();
  const lengths = useLengths();
  const { data, isPending, refetch } = usePublicMeta();
  if (isPending) return <Loading what="plans" />;
  if (!data) return <Failed what="plans" retry={refetch} />;
  return (
    <div className="ps-plans">
      {data.freeDays !== null && (
        <p className="ps-free">
          <FreeDays />
        </p>
      )}
      {data.plans.length === 0 ? (
        <p className="ps-note">{t("Plans will show here soon.")}</p>
      ) : (
        <>
          <ul>
            {data.plans.map((p) => (
              <li key={p.code}>
                <span className="ps-plan-length">
                  {lengths.plan(p.days)}
                  <small>{t("{n} days", { n: p.days })}</small>
                </span>
                <strong>{formatPaise(p.pricePaise)}</strong>
              </li>
            ))}
          </ul>
          {data.gstIncluded && <p className="ps-small">{t("Prices include GST.")}</p>}
        </>
      )}
    </div>
  );
}

/** Only what the API sends. Nothing set up yet = nothing shown. */
export function SupportContact() {
  const { t } = useLanguage();
  const support = usePublicMeta().data?.support;
  const email = support?.email ?? CONTACT_EMAIL;
  const phone = support?.phone;
  const replyHours = support?.replyHours ?? null;
  return (
    <section className="ps-contact" aria-labelledby="contact">
      <h2 id="contact">{t("Contact us")}</h2>
      <ul>
        <li>
          {t("Email")} <a href={`mailto:${email}`}>{email}</a>
        </li>
        {phone && (
          <li>
            {t("Phone")} <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>{phone}</a>
          </li>
        )}
      </ul>
      {replyHours !== null && (
        <p>
          {replyHours === 1
            ? t("We aim to reply within 1 hour.")
            : t("We aim to reply within {n} hours.", { n: replyHours })}
        </p>
      )}
    </section>
  );
}
