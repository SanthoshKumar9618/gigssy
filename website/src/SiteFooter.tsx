import { Link } from "react-router";

const LINKS = [
  ["/pricing", "Pricing"],
  ["/safety", "Safety"],
  ["/help", "Help"],
  ["/refunds", "Refunds"],
  ["/terms", "Terms"],
  ["/privacy", "Privacy"],
  ["/delete-account", "Delete account"],
] as const;

export function SiteFooter() {
  return (
    <footer className="ps-footer">
      <div className="ps-wrap ps-footer-row">
        <p>Gigssy. Same-day local work, across India.</p>
        <nav aria-label="Footer">
          {LINKS.map(([to, label]) => (
            <Link key={to} to={to}>
              {label}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}
