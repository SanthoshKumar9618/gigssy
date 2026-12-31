import type { City } from "./meta";

/** Names people still type -> the name in our list. Only helps the search; never shown. */
const OLD_NAMES: Record<string, string> = {
  allahabad: "prayagraj",
  bangalore: "bengaluru",
  baroda: "vadodara",
  belgaum: "belagavi",
  bombay: "mumbai",
  calcutta: "kolkata",
  calicut: "kozhikode",
  cochin: "kochi",
  gurgaon: "gurugram",
  hubli: "hubballi",
  madras: "chennai",
  mangalore: "mangaluru",
  mysore: "mysuru",
  pondicherry: "puducherry",
  poona: "pune",
  trivandrum: "thiruvananthapuram",
  vizag: "visakhapatnam",
};

const plain = (text: string) => text.trim().toLowerCase();

/** Cities whose name (any word of it) or state starts with what was typed; from 2 letters on. */
export function findCities(cities: City[], typed: string): City[] {
  const word = plain(typed);
  if (word.length < 2) return [];
  const old = Object.keys(OLD_NAMES).find((name) => word.length > 3 && name.startsWith(word));
  const wanted = old ? [word, OLD_NAMES[old]] : [word];
  const starts = (text: string) =>
    wanted.some((w) => plain(text).startsWith(w) || plain(text).split(/[\s(-]+/).some((part) => part.startsWith(w)));
  const byName = cities.filter((c) => starts(c.name));
  return byName.length > 0 ? byName : cities.filter((c) => starts(c.state));
}

/** "Karnataka" -> its cities, both in alphabetical order. */
export function byState(cities: City[]): Array<[string, City[]]> {
  const groups = new Map<string, City[]>();
  for (const city of cities) groups.set(city.state, [...(groups.get(city.state) ?? []), city]);
  return [...groups]
    .map(([state, list]): [string, City[]] => [state, list.sort((a, b) => a.name.localeCompare(b.name))])
    .sort(([a], [b]) => a.localeCompare(b));
}
