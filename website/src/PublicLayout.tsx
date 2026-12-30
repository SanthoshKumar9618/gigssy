import { useLayoutEffect } from "react";
import { Outlet, useLocation, useNavigationType } from "react-router";
import { usePageInfo } from "./pageInfo";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";

export function PublicLayout() {
  const { pathname, hash } = useLocation();
  const navigation = useNavigationType();
  usePageInfo(pathname);
  // "/#how-it-works" goes to that part; any other new page starts at its top. Back and Forward
  // (POP) keep the browser's own position, except when the address itself names a part.
  useLayoutEffect(() => {
    const part = hash ? document.getElementById(hash.slice(1)) : null;
    if (part) part.scrollIntoView();
    else if (navigation !== "POP") document.documentElement.scrollTop = 0;
  }, [pathname, hash, navigation]);

  return (
    <div className="public-site">
      <a className="ps-skip" href="#content">
        Skip to content
      </a>
      <SiteHeader />
      <main id="content" tabIndex={-1}>
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
}
