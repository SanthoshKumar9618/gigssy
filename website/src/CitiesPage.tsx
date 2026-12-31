import { useState } from "react";
import { byState, findCities } from "./cities";
import { CitySearch } from "./CitySearch";
import { useLanguage } from "./i18n";
import { Failed, Loading } from "./LiveData";
import { usePublicMeta } from "./meta";

export function CitiesPage() {
  const { t } = useLanguage();
  const { data, isPending, refetch } = usePublicMeta();
  const [typed, setTyped] = useState("");
  const cities = data?.cities ?? [];
  const found = findCities(cities, typed);
  return (
    <div className="ps-wrap ps-page ps-page-wide">
      <h1>{t("Where Gigssy is open")}</h1>
      {isPending && <Loading what="cities" />}
      {!isPending && !data && <Failed what="cities" retry={refetch} />}
      {data && cities.length === 0 && <p className="ps-note">{t("Cities will show here soon.")}</p>}
      {cities.length > 0 && (
        <>
          <CitySearch typed={typed} onType={setTyped} found={found} total={cities.length} />
          <div className="ps-states">
            {byState(found.length > 0 ? found : cities).map(([state, list]) => (
              <section key={state}>
                <h2>{state}</h2>
                <p>{list.map((c) => c.name).join(", ")}</p>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
