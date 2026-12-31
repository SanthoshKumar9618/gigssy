import { useId } from "react";
import { Link } from "react-router";
import { useLanguage } from "./i18n";
import type { City } from "./meta";

function Answer({ typed, found, total }: { typed: string; found: City[]; total: number }) {
  const { t } = useLanguage();
  if (typed.trim().length < 2) return <>{t("Open in {n} cities.", { n: total })}</>;
  if (found.length === 0) {
    return <>{t("We can't find that name. Check the spelling, or look at the list of all cities.")}</>;
  }
  if (found.length === 1) {
    return <strong>{t("Yes, Gigssy is open in {city}.", { city: `${found[0].name}, ${found[0].state}` })}</strong>;
  }
  const shown = found.slice(0, 4);
  const names = shown.map((c) => c.name).join(", ");
  const n = found.length - shown.length;
  return <>{n > 0 ? t("Open in {names} and {n} more.", { names, n }) : t("Open in {names}.", { names })}</>;
}

export function CitySearch({
  typed,
  onType,
  found,
  total,
  allLink = false,
}: {
  typed: string;
  onType: (text: string) => void;
  found: City[];
  total: number;
  allLink?: boolean;
}) {
  const { t } = useLanguage();
  const id = useId();
  return (
    <div className="ps-city-search">
      <label htmlFor={id}>{t("Is Gigssy in your city?")}</label>
      <input
        id={id}
        type="search"
        placeholder={t("Type your city")}
        autoComplete="off"
        value={typed}
        onChange={(e) => onType(e.target.value)}
      />
      <p role="status">
        <Answer typed={typed} found={found} total={total} />
      </p>
      {allLink && (
        <Link to="/cities" className="ps-more">
          {t("See all cities")}
        </Link>
      )}
    </div>
  );
}
