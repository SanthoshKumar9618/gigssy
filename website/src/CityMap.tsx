import { useLanguage } from "./i18n";
import type { City } from "./meta";

const WIDTH = 280;
const HEIGHT = 290;
// Degrees to picture: one degree of longitude is about 0.92 of one of latitude over India.
const x = (lng: number) => (lng - 67.5) * 9.3;
const y = (lat: number) => (35.8 - lat) * 10.1;

/** One dot for each city where Gigssy is open. No borders are drawn: only our own data. */
export function CityMap({ cities, found }: { cities: City[]; found: City[] }) {
  const { t } = useLanguage();
  const codes = new Set(found.map((c) => c.code));
  return (
    <svg
      className="ps-map"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={t("Map of India with {n} cities where Gigssy is open", { n: cities.length })}
      data-searching={found.length > 0}
    >
      {cities.map((c) => (
        <circle
          key={c.code}
          cx={x(c.lng)}
          cy={y(c.lat)}
          r={codes.has(c.code) ? 5.5 : 2.9}
          className={codes.has(c.code) ? "ps-dot ps-dot-found" : "ps-dot"}
          style={{ animationDelay: `${Math.round(y(c.lat) * 2.5)}ms` }}
        />
      ))}
    </svg>
  );
}
