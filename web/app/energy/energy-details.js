import { useEffect, useRef, useState } from "react";
import { readEnergyDay } from "./use-energy-cloud";
import styles from "./energy.module.css";

export const series = {
  grid: ["Prelievo dalla rete", "grid_import_w"],
  export: ["Immissione in rete", "grid_export_w"],
  solar: ["Fotovoltaico", "pv_power_w"],
  netHome: ["Solo casa", "netHome"],
  home: ["Casa · consumo totale", "load_power_w"],
  battery: ["Batteria · scarica", "battery_power_w"],
  batteryCharge: ["Batteria · carica", "battery_power_w", -1],
  tesla: ["Tesla"],
  jaecoo: ["Jaecoo 7", "jaecoo_power_w"],
  climate: ["Clima · totale", "climate_power_w"],
  heatPump: ["Pompa di calore", "heat_pump_power_w"],
  airConditioner: ["Climatizzatore", "air_conditioner_power_w"]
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

const detailAreas = {
  grid: { title: "Rete", symbol: "↔", color: "#a3dffd", keys: ["grid", "export"] },
  solar: { title: "Fotovoltaico", symbol: "☀", color: "#f2ce75", keys: ["solar"] },
  home: { title: "Casa", symbol: "⌂", color: "#a7efba", keys: ["home"] },
  battery: { title: "Batteria", symbol: "▣", color: "#e0c3fa", keys: ["battery", "batteryCharge"] },
  tesla: { title: "Tesla", symbol: "↯", color: "#7de6bd", keys: [] },
  jaecoo: { title: "Jaecoo 7", symbol: "↯", color: "#9ce2c0", keys: ["jaecoo"] },
  climate: { title: "Climatizzazione", symbol: "✧", color: "#76caff", keys: ["climate", "heatPump", "airConditioner"] }
};

function Metric({ label, value, unit, hint }) {
  return <div><dt>{label}</dt><dd>{Number.isFinite(value)
    ? <>{format.format(value)} <span>{unit}</span></> : "—"}</dd>
    {hint && <small>{hint}</small>}</div>;
}

function DailySection({ seriesKey, rows }) {
  const [label, field, sign = 1] = series[seriesKey];
  const data = summarize(rows, field, sign);
  if (!data.peak) return <section className={styles.detailSection}><h3>{label}</h3><p>Nessun campione oggi.</p></section>;
  return <section className={styles.detailSection}>
    <h3>{label}</h3>
    <dl className={styles.detailMetrics}>
      <Metric label="Energia stimata" value={data.measuredMs ? data.kwh : null} unit="kWh" />
      <Metric label="Picco campionato" value={data.peak.w / 1000} unit="kW" hint={time.format(data.peak.t)} />
      <Metric label="Potenza media" value={data.measuredMs ? data.kwh * 3600000 / data.measuredMs : null} unit="kW" />
      <Metric label="Campioni" value={data.points.length} />
    </dl>
    {data.points.length > 1 && <Trend points={data.points} max={data.peak.w} />}
  </section>;
}

export default function EnergyDetails({ area, onClose, sample, tesla, historical = true }) {
  const dialog = useRef(null);
  const [reading, setReading] = useState(null);
  const { title, symbol, color, keys } = detailAreas[area];
  const canRead = historical && keys.length > 0;
  useEffect(() => { dialog.current.showModal(); }, []);
  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    readEnergyDay(controller.signal).then(rows => {
      if (!controller.signal.aborted) setReading({ rows });
    }).catch(() => {
      if (!controller.signal.aborted) setReading({ error: true });
    });
    return () => controller.abort();
  }, [canRead]);
  const measurements = sample?.measurements ?? {};
  const teslaVisible = tesla?.home_connected === true;
  const lastTesla = tesla?.last_known || !(Date.parse(tesla?.valid_until) > Date.now());
  const teslaStatus = teslaVisible
    ? lastTesla ? "Ultimo stato verificato: collegata a casa. La misura può essere cambiata." : "Collegata a casa."
    : tesla?.connection_state === "disconnected" ? "Ultimo stato verificato: cavo scollegato."
    : tesla?.connection_state === "away" ? "Ultimo stato verificato: fuori casa."
    : "Stato del cavo non verificato.";
  const teslaMeasurements = teslaVisible ? tesla.measurements : null;
  const observed = Date.parse(area === "tesla" ? tesla?.observed_at : sample?.sample_timestamp);
  const teslaSoc = teslaMeasurements?.tesla_soc_pct;
  const charge = area === "battery" ? measurements.battery_soc_pct
    : Number.isFinite(teslaSoc) ? Math.round(teslaSoc) : null;

  return <dialog ref={dialog} className={styles.details} onClose={onClose} aria-labelledby="energy-details-title"
    style={{ "--detail-accent": color }}>
    <div className={styles.detailInner}>
      <header className={styles.detailHeader}>
        <span className={styles.detailSymbol} aria-hidden="true">{symbol}</span>
        <h2 id="energy-details-title">{title}</h2>
        <button type="button" onClick={() => dialog.current.close()} aria-label="Chiudi dettaglio">×</button>
      </header>
      <section className={styles.detailSection}>
        <h3>Ultima misura {Number.isFinite(observed) && <small>{time.format(observed)}</small>}</h3>
        <dl className={styles.detailMetrics}>
          {keys.map(key => {
            const [label, field, sign = 1] = series[key];
            const watts = measurements[field];
            return <Metric key={key} label={keys.length > 1 ? label : "Potenza"}
              value={Number.isFinite(watts) ? Math.max(0, watts * sign / 1000) : null} unit="kW" />;
          })}
          {area === "tesla" && <Metric label="Potenza di ricarica"
            value={teslaMeasurements?.tesla_charge_power_w / 1000} unit="kW" />}
          {(area === "battery" || area === "tesla") && <Metric label="Carica" value={charge} unit="%" />}
        </dl>
      </section>
      {canRead && <div className={styles.detailHistory}>
        <h3>Oggi</h3>
        {!reading ? <p role="status">Caricamento…</p>
          : reading.error ? <p role="alert">Storico non disponibile.</p>
          : keys.map(key => <DailySection key={key} seriesKey={key} rows={reading.rows} />)}
      </div>}
      {area === "tesla" && <p className={styles.detailFootnote}>{teslaStatus}</p>}
      {reading?.rows?.length > 0 && <p className={styles.detailFootnote}>Energia e potenza media calcolate sugli intervalli campionati fino a 25 secondi.</p>}
    </div>
  </dialog>;
}
