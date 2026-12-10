import { useEffect, useRef, useState } from "react";
import { readEnergyDay } from "./use-energy-cloud";
import styles from "./energy.module.css";

export const series = {
  grid: ["Prelievo dalla rete", "grid_import_w"],
  export: ["Immissione in rete", "grid_export_w"],
  solar: ["Fotovoltaico", "pv_power_w"],
  home: ["Casa · consumo totale", "load_power_w"],
  battery: ["Batteria · scarica", "battery_power_w"],
  batteryCharge: ["Batteria · carica", "battery_power_w", -1],
  tesla: ["Tesla"],
  climate: ["Climatizzazione", "climate_power_w"]
};
const format = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2 });
const time = new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", timeStyle: "short" });
const maxGap = 25_000;

export function summarize(rows, field, sign) {
  const points = rows.flatMap(row => {
    const power = row.measurements?.[field];
    return Number.isFinite(power) ? [{ t: Date.parse(row.sample_timestamp), w: Math.max(0, sign * power) }] : [];
  });
  let peak = null;
  let wattMillis = 0;
  let measuredMs = 0;
  for (const [index, point] of points.entries()) {
    if (!peak || point.w > peak.w) peak = point;
    const previous = points[index - 1];
    if (!previous) continue;
    const gap = point.t - previous.t;
    if (gap > 0 && gap <= maxGap) {
      wattMillis += (point.w + previous.w) / 2 * gap;
      measuredMs += gap;
    }
  }
  return { points, peak, measuredMs, kwh: wattMillis / 3.6e9 };
}

function Trend({ points, max }) {
  const first = points[0].t;
  const last = points.at(-1).t;
  const span = Math.max(last - first, 1);
  const path = points.map(({ t, w }, index) => {
    const x = ((t - first) / span * 380 + 10).toFixed(2);
    const y = (145 - w / Math.max(max, 1) * 130).toFixed(2);
    const command = index && t - points[index - 1].t <= maxGap ? "L" : "M";
    return `${command}${x} ${y}`;
  }).join(" ");
  return <>
    <svg viewBox="0 0 400 155" role="img" aria-label="Andamento della potenza nel periodo campionato">
      <path d="M10 15H390 M10 80H390 M10 145H390" stroke="#527b6e" fill="none" />
      <path d={path} fill="none" stroke="#81e8ba" strokeWidth="2" />
    </svg>
    <div className={styles.chartHours}><span>{time.format(first)}</span><span>{time.format(last)}</span></div>
  </>;
}

export default function EnergyDetails({ area, onClose }) {
  const dialog = useRef(null);
  const [selected, setSelected] = useState(area);
  const [reading, setReading] = useState(null);
  const [label, field, sign = 1] = series[selected];
  useEffect(() => { dialog.current.showModal(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    readEnergyDay(controller.signal).then(rows => {
      if (!controller.signal.aborted) setReading({ rows });
    }).catch(() => {
      if (!controller.signal.aborted) setReading({ error: true });
    });
    return () => controller.abort();
  }, []);
  const data = field && reading?.rows ? summarize(reading.rows, field, sign) : null;
  return <dialog ref={dialog} className={styles.details} onClose={onClose} aria-labelledby="energy-details-title">
    <header>
      <h2 id="energy-details-title">Oggi</h2>
      <button type="button" onClick={() => dialog.current.close()}>Chiudi</button>
    </header>
    <select aria-label="Serie del grafico" value={selected} onChange={event => setSelected(event.target.value)}>
      {Object.entries(series).map(([key, [name]]) => <option key={key} value={key}>{name}</option>)}
    </select>
    {!field ? <p>Lo storico delle ricariche richiede una misura continua della potenza.</p>
      : !reading ? <p role="status">Caricamento…</p>
      : reading.error ? <p role="alert">Storico non disponibile. Riapri il dettaglio per riprovare.</p>
      : !data.peak ? <p>Oggi non sono disponibili misure per {label.toLowerCase()}.</p>
      : <>
        <dl>
          <div><dt>Picco campionato</dt><dd>{format.format(data.peak.w / 1000)} kW</dd><small>{time.format(data.peak.t)}</small></div>
          <div><dt>Energia stimata</dt><dd>{data.measuredMs ? `${format.format(data.kwh)} kWh` : "—"}</dd></div>
        </dl>
        {data.points.length > 1 && <Trend points={data.points} max={data.peak.w} />}
        <p><small>L’energia usa solo gli intervalli con campioni a distanza di 25 secondi o meno.</small></p>
      </>}
  </dialog>;
}
