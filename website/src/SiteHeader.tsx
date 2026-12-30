import { useEffect, useRef, useState } from "react";
import { Menu, X } from "lucide-react";
import { Link, NavLink, useLocation } from "react-router";
import MARK from "./assets/logo-mark.png";
import WORDMARK from "./assets/wordmark.png";
import { DownloadButton } from "./DownloadButton";

export function SiteHeader() {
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
          <img src={WORDMARK} alt="" width={78} height={25} />
        </Link>
        <button
          ref={button}
          type="button"
          className="ps-menu-btn"
          aria-expanded={open}
          aria-controls="site-menu"
          onClick={() => setOpen(!open)}
        >
          {open ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />}
          {open ? "Close" : "Menu"}
        </button>
        <nav id="site-menu" className="ps-nav" data-open={open} aria-label="Main">
          <Link to="/#how-it-works">How it works</Link>
          <NavLink to="/pricing">Pricing</NavLink>
          <NavLink to="/safety">Safety</NavLink>
          <NavLink to="/help">Help</NavLink>
          <DownloadButton short />
        </nav>
      </div>
    </header>
  );
}
