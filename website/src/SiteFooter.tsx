import { Link } from "react-router";
import MARK from "./assets/logo-mark.png";
import WORDMARK from "./assets/wordmark.png";
import { CONTACT_EMAIL } from "./contact";
import { useLanguage } from "./i18n";
import { usePublicMeta } from "./meta";

const GROUPS = [
  {
    title: "Gigssy",
    links: [
      ["/#what-is-gigssy", "What is Gigssy?"],
      ["/for-clients", "For clients"],
      ["/for-workers", "For workers"],
      ["/cities", "Cities"],
      ["/pricing", "Pricing"],
    ],
  },
  {
    title: "Support",
    links: [
      ["/help", "Help"],
      ["/safety", "Safety"],
      ["/refunds", "Refunds"],
    ],
  },
  {
    title: "Your rights",
    links: [
      ["/terms", "Terms"],
      ["/privacy", "Privacy"],
      ["/delete-account", "Delete account"],
    ],
  },
] as const;

export function SiteFooter() {
  const { t } = useLanguage();
  const email = usePublicMeta().data?.support.email ?? CONTACT_EMAIL;
  return (
    <footer className="ps-footer">
      <div className="ps-wrap ps-footer-row">
        <div>
          <div className="ps-footer-logo">
            <img src={MARK} alt="" width={52} height={52} />
            <div>
              <img src={WORDMARK} alt="Gigssy" width={100} height={32} />
              {/* Part of the logo, so it stays in English like the name. */}
              <span lang="en">Post your work, Find your gig.</span>
            </div>
          </div>
          <p>{t("Gigssy. Same-day local work, across India.")}</p>
          <a href={`mailto:${email}`}>{email}</a>
        </div>
        <nav aria-label="Footer">
          {GROUPS.map((group) => (
            <div key={group.title}>
              <h2>{group.title === "Gigssy" ? "Gigssy" : t(group.title)}</h2>
              {group.links.map(([to, label]) => (
                <Link key={to} to={to}>
                  {t(label)}
                </Link>
              ))}
            </div>
          ))}
        </nav>
      </div>
    </footer>
  );
}
