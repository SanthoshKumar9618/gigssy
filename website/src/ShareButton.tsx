import { MessageCircle } from "lucide-react";
import { useLanguage } from "./i18n";
import { SITE_URL } from "./pageInfo";

/** Opens WhatsApp with the message ready; the person picks who gets it. */
export function ShareButton() {
  const { lang, t } = useLanguage();
  const url = lang === "en" ? SITE_URL : `${SITE_URL}/?lang=${lang}`;
  const text = t("Everyone has a skill. Someone nearby needs it. Gigssy brings them together: {url}", { url });
  return (
    <a
      className="ps-btn ps-btn-quiet"
      href={`https://wa.me/?text=${encodeURIComponent(text)}`}
      target="_blank"
      rel="noopener noreferrer"
    >
      <MessageCircle size={18} aria-hidden />
      {t("Share on WhatsApp")}
    </a>
  );
}
