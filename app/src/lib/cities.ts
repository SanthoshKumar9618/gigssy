import type { Coords } from "./location";

export interface City {
  code: string;
  name: string;
  is_live: boolean;
  state?: string;
  /** City centre. Missing from servers older than 0019_all_india_cities. */
  lat?: number;
  lng?: number;
}

/** Further than this from every city means the phone isn't in India (or the fix is wrong). */
const MAX_KM = 400;

/** Old names people still type -> part of the name in our list. */
const OLD_NAMES: Record<string, string> = {
  bangalore: "bengaluru",
  mysore: "mysuru",
  mangalore: "mangaluru",
  hubli: "hubballi",
  belgaum: "belagavi",
  gulbarga: "kalaburagi",
  bellary: "ballari",
  shimoga: "shivamogga",
  madras: "chennai",
  trichy: "tiruchirappalli",
  pondicherry: "puducherry",
  trivandrum: "thiruvananthapuram",
  cochin: "kochi",
  calicut: "kozhikode",
  vizag: "visakhapatnam",
  bombay: "mumbai",
  poona: "pune",
  aurangabad: "sambhajinagar",
  baroda: "vadodara",
  gurgaon: "gurugram",
  allahabad: "prayagraj",
  benares: "varanasi",
  calcutta: "kolkata",
  goa: "panaji",
};

function kmBetween(a: Coords, b: Coords): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** The open city closest to the phone. Worked out on the phone: the location isn't sent. */
export function nearestCity(cities: City[], at: Coords): City | null {
  let best: City | null = null;
  let bestKm = MAX_KM;
  for (const c of cities) {
    if (!c.is_live || c.lat == null || c.lng == null) continue;
    const km = kmBetween(at, { lat: c.lat, lng: c.lng });
    if (km <= bestKm) {
      best = c;
      bestKm = km;
    }
  }
  return best;
}

/** Open cities whose name or state contains the text; names that start with it come first. */
export function searchCities(cities: City[], text: string, limit = 8): City[] {
  const typed = text.trim().toLowerCase();
  if (typed.length < 2) return [];
  const old = Object.keys(OLD_NAMES).find((k) => k.startsWith(typed) && typed.length >= 3);
  const rank = (c: City): number => {
    const name = c.name.toLowerCase();
    if (name.startsWith(typed)) return 0;
    if (old && name.includes(OLD_NAMES[old])) return 1;
    if (name.includes(typed)) return 2;
    return c.state?.toLowerCase().includes(typed) ? 3 : 9;
  };
  return cities
    .filter((c) => c.is_live && rank(c) < 9)
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .slice(0, limit);
}
