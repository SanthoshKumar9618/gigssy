import { useState, type KeyboardEvent } from "react";
import type { WeekMetrics } from "../api/types";
import { monthLabel } from "../pages/insights/logic";
import { axisTicks, weekLabel } from "../pages/metrics/logic";

/** What a bar stands for: a week of the weekly metrics, or a month (then week_start is its first day). */
export interface ChartBar {
  week_start: string;
  partial: boolean;
}

export interface ChartSeries<T extends ChartBar = WeekMetrics> {
  label: string;
  /** One of the --chart-* colours. A series keeps its colour whatever the range is. */
  color: string;
  value: (w: T) => number;
}

interface WeekChartProps<T extends ChartBar> {
  title: string;
  note: string;
  /** Newest first, as the API sends them. Drawn oldest first. */
  weeks: T[];
  series: ChartSeries<T>[];
  unit?: "week" | "month";
  /** One bar per week with the series on top of each other: only for parts of one total. */
  stacked?: boolean;
  format?: (v: number) => string;
}

const HEIGHT = 180;

/**
 * Bars per week. Hover, tap or the arrow keys show one week's numbers; the same numbers are in
 * the table view, so nothing is only in the drawing.
 */
export function WeekChart<T extends ChartBar>({
  title,
  note,
  weeks,
  series,
  unit = "week",
  stacked = false,
  format = String,
}: WeekChartProps<T>) {
  const nameOf = unit === "week" ? weekLabel : monthLabel;
  const [active, setActive] = useState<number | null>(null);
  const cols = [...weeks].reverse();
  const total = (w: T) => series.reduce((sum, s) => sum + s.value(w), 0);
  const highest = Math.max(0, ...cols.map((w) => (stacked ? total(w) : Math.max(...series.map((s) => s.value(w))))));
  const ticks = axisTicks(highest);
  const top = ticks[ticks.length - 1];
  const px = (v: number) => (v > 0 ? Math.max(2, (v / top) * HEIGHT) : 0);
  const labelEvery = Math.ceil(cols.length / 6);
  const shown = active === null ? undefined : cols[active];

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") return setActive(null);
    const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    setActive((i) => Math.min(cols.length - 1, Math.max(0, (i ?? cols.length - 1) + step)));
  }

  return (
    <section className="card section" aria-label={title}>
      <div className="chart-head">
        <div>
          <h2>{title}</h2>
          <span>{note}</span>
        </div>
        <ul className="chart-legend">
          {series.map((s) => (
            <li key={s.label}>
              <i style={{ background: s.color }} /> {s.label}
            </li>
          ))}
        </ul>
      </div>
      {highest === 0 ? (
        <p className="chart-empty">Nothing in these {unit}s yet.</p>
      ) : (
        <div
          className="chart"
          role="group"
          tabIndex={0}
          aria-label={`${title}, bars per ${unit}. Use the left and right arrow keys to read a ${unit}.`}
          onFocus={() => setActive((i) => i ?? cols.length - 1)}
          onBlur={() => setActive(null)}
          onKeyDown={onKeyDown}
          onPointerLeave={() => setActive(null)}
        >
          <div className="chart-plot" style={{ height: HEIGHT }}>
            {ticks.map((t) => (
              <div key={t} className="chart-line" style={{ bottom: (t / top) * HEIGHT }}>
                <span>{format(t)}</span>
              </div>
            ))}
            <div className="chart-cols" style={{ gap: cols.length > 12 ? 2 : 6 }}>
              {cols.map((w, i) => (
                <div
                  key={w.week_start}
                  className={`chart-col${stacked ? " stacked" : ""}${w.partial ? " partial" : ""}${i === active ? " active" : ""}`}
                  data-testid={`week-${w.week_start}`}
                  onPointerEnter={() => setActive(i)}
                  onPointerDown={() => setActive(i)}
                >
                  {(stacked ? series.filter((s) => s.value(w) > 0) : series).map((s) => (
                    <i key={s.label} style={{ height: px(s.value(w)), background: s.color }} />
                  ))}
                </div>
              ))}
            </div>
            {shown && active !== null && (
              <div
                className="chart-tip"
                role="status"
                style={active < cols.length / 2 ? { left: `${((active + 1) / cols.length) * 100}%` } : { right: `${((cols.length - active) / cols.length) * 100}%` }}
              >
                <b>
                  {unit === "week" && "Week of "}
                  {nameOf(shown.week_start)}
                  {shown.partial && ", so far"}
                </b>
                {series.map((s) => (
                  <span key={s.label}>
                    <i style={{ background: s.color }} />
                    <strong>{format(s.value(shown))}</strong> {s.label}
                  </span>
                ))}
                {stacked && (
                  <span>
                    <i />
                    <strong>{format(total(shown))}</strong> Total
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="chart-weeks" aria-hidden>
            {cols.map((w, i) => (
              <span key={w.week_start}>
                {(cols.length - 1 - i) % labelEvery === 0 && `${nameOf(w.week_start)}${w.partial ? "*" : ""}`}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
