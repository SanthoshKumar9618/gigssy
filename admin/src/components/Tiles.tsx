export interface Tile {
  label: string;
  value: string;
  hint?: string;
}

/** The row of numbers on top of a staff page. */
export function Tiles({ tiles }: { tiles: Tile[] }) {
  return (
    <div className="kpi-grid">
      {tiles.map((t) => (
        <div key={t.label} className="kpi-tile" role="group" aria-label={t.label}>
          <span className="kpi-tile-head">{t.label}</span>
          <span className="kpi-value">{t.value}</span>
          {t.hint && <span className="kpi-hint">{t.hint}</span>}
        </div>
      ))}
    </div>
  );
}
