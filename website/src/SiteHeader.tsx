import { useEffect, useRef, useState } from "react";
import { Menu, X } from "lucide-react";
import { Link, NavLink, useLocation } from "react-router";
import MARK from "./assets/logo-mark.png";
import WORDMARK from "./assets/wordmark.png";
import { DownloadButton } from "./DownloadButton";
import { LANGUAGES, useLanguage, type Lang } from "./i18n";

export function SiteHeader() {
  const { lang, setLang, t } = useLanguage();
  // On phones and tablets (CSS) the links sit behind the Menu button; wide screens ignore this.
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { key } = useLocation();
  useEffect(() => setOpen(false), [key]); // any link closes the menu, also one to this page

  return (
    <header
      className="ps-header"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          setOpen(false);
          button.current?.focus();
        }
      }}
    >
      <div className="ps-wrap ps-header-row">
        <Link to="/" className="ps-logo" aria-label="Gigssy home">
          <img src={MARK} alt="" width={40} height={40} />
          <img src={WORDMARK} alt="" width={85} height={27} />
        </Link>
        <select
          className="ps-language"
          aria-label={t("Language")}
          value={lang}
          onChange={(e) => setLang(e.target.value as Lang)}
        >
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code} lang={l.code}>
              {l.name}
            </option>
          ))}
        </select>
        <button
          ref={button}
          type="button"
          className="ps-menu-btn"
          aria-expanded={open}
          aria-controls="site-menu"
          onClick={() => setOpen(!open)}
        >
          {open ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />}
          <span>{t(open ? "Close" : "Menu")}</span>
        </button>
        <nav id="site-menu" className="ps-nav" data-open={open} aria-label="Main">
          <Link to="/#how-it-works">{t("How it works")}</Link>
          <NavLink to="/for-clients">{t("For clients")}</NavLink>
          <NavLink to="/for-workers">{t("For workers")}</NavLink>
          <NavLink to="/pricing">{t("Pricing")}</NavLink>
          <NavLink to="/safety">{t("Safety")}</NavLink>
          <NavLink to="/help">{t("Help")}</NavLink>
          <DownloadButton short />
        </nav>
      </div>
    </header>
  );
}
