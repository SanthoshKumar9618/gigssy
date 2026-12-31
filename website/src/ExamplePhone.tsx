import { useLanguage } from "./i18n";

const GIGS = [
  ["Help moving a sofa", "Today, 4 pm", "1.2", "₹600"],
  ["Walk two dogs", "Today, 6 pm", "0.8", "₹250"],
  ["Serve at a family dinner", "Tomorrow, 7 pm", "3.5", "₹900"],
] as const;

/** A drawing of the gig list, not a real screen or real gigs: the page says "Example". */
export function ExamplePhone() {
  const { t } = useLanguage();
  return (
    <figure className="ps-phone-figure">
      <div className="ps-phone">
        <p className="ps-phone-title">{t("Gigs near you")}</p>
        <ul>
          {GIGS.map(([title, when, far, pay]) => (
            <li key={title}>
              <span>
                <b>{t(title)}</b>
                {t(when)}
                <br />
                {t("{km} km away", { km: far })}
              </span>
              <strong>{pay}</strong>
            </li>
          ))}
        </ul>
      </div>
      <figcaption>{t("Example")}</figcaption>
    </figure>
  );
}
