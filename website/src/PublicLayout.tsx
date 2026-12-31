import { useLayoutEffect } from "react";
import { Outlet, useLocation, useNavigationType } from "react-router";
import { useLanguage } from "./i18n";
import { usePageInfo } from "./pageInfo";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";

/** Rules and refund texts that a lawyer still has to read: one language until then. */
const ENGLISH_ONLY = ["/refunds", "/terms", "/privacy", "/delete-account"];

export function PublicLayout() {
  const { lang, t } = useLanguage();
  const { pathname, hash } = useLocation();
  const navigation = useNavigationType();
  const english = ENGLISH_ONLY.includes(pathname.replace(/\/+$/, ""));
  usePageInfo(pathname);
  // "/#how-it-works" goes to that part; any other new page starts at its top. Back and Forward
  // (POP) keep the browser's own position, except when the address itself names a part.
  useLayoutEffect(() => {
    const part = hash ? document.getElementById(hash.slice(1)) : null;
    if (part) part.scrollIntoView();
    else if (navigation !== "POP") document.documentElement.scrollTop = 0;
  }, [pathname, hash, navigation]);

  return (
    <div className="public-site" lang={lang}>
      <a className="ps-skip" href="#content">
        {t("Skip to content")}
      </a>
      <SiteHeader />
      {english && lang !== "en" && <p className="ps-english">{t("This page is in English.")}</p>}
      <main id="content" tabIndex={-1} lang={english ? "en" : lang}>
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
}
