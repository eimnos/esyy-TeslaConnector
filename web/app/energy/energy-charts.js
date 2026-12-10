"use client";

import { useEffect, useMemo, useState } from "react";
import { series, summarize } from "./energy-details";
import { energyDate, readEnergyDay } from "./use-energy-cloud";
import EnergyNav from "./energy-nav";
import styles from "./energy.module.css";

const colors = { solar: "#ffcb68", home: "#81e8ba", grid: "#87caff", export: "#eea3d8", battery: "#c5a5ff", batteryCharge: "#ffc4a0", climate: "#d0e97a" };
const windows = { day: [0, 1440], morning: [0, 720], afternoon: [720, 1440] };
const hour = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Rome", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const kw = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2 });

function minuteOfDay(t) {
  const [hours, minutes, seconds] = hour.format(t).split(":").map(Number);
  return hours * 60 + minutes + seconds / 60;
}

function clock(value) {
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
}

export default function EnergyCharts() {
  const [day, setDay] = useState(energyDate);
  const [period, setPeriod] = useState("day");
  const [selected, setSelected] = useState(["solar", "home", "grid"]);
  const [cursor, setCursor] = useState(null);
  const [reading, setReading] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    readEnergyDay(controller.signal, day).then(rows => {
      if (!controller.signal.aborted) setReading({ day, rows });
    }).catch(() => {
      if (!controller.signal.aborted) setReading({ day, error: true });
    });
    return () => controller.abort();
  }, [day]);
  const active = reading?.day === day ? reading : null;
  const [start, end] = windows[period];
  const lines = useMemo(() => selected.map(key => {
    const [label, field, sign = 1] = series[key];
    const points = active?.rows ? summarize(active.rows, field, sign).points
      .map(point => ({ ...point, minute: minuteOfDay(point.t) }))
      .filter(point => point.minute >= start && point.minute <= end) : [];
    return { key, label, points };
  }), [active, selected, start, end]);
  const max = Math.max(1000, ...lines.map(line => line.points.reduce((peak, point) => Math.max(peak, point.w), 0)));
  const x = minute => 45 + (minute - start) / (end - start) * 535;
  const step = (end - start) / 4;

  function moveCursor(event) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const relative = ((event.clientX - bounds.left) / bounds.width * 600 - 45) / 535;
    setCursor(start + Math.max(0, Math.min(1, relative)) * (end - start));
  }

  return <main className={styles.explorer} data-energy-shell>
    <h1>Grafici energia</h1>
    <div className={styles.chartFilters}>
      <label>Giorno <input type="date" value={day} max={energyDate()} onChange={event => {
        if (event.target.value) { setDay(event.target.value); setCursor(null); }
      }} /></label>
      <label>Fascia oraria <select value={period} onChange={event => { setPeriod(event.target.value); setCursor(null); }}>
        <option value="day">Giornata</option><option value="morning">00:00–12:00</option><option value="afternoon">12:00–24:00</option>
      </select></label>
    </div>
    <div className={styles.chartSeries} aria-label="Serie da confrontare">
      {Object.entries(colors).map(([key, color]) => <button key={key} type="button" style={{ "--series": color }}
        aria-pressed={selected.includes(key)} onClick={() => setSelected(keys => keys.includes(key)
          ? keys.filter(item => item !== key) : [...keys, key])}>{series[key][0]}</button>)}
    </div>
    {!active ? <p role="status">Caricamento…</p> : active.error ? <p role="alert">Impossibile leggere lo storico.</p>
      : !lines.some(line => line.points.length) ? <p>{selected.length ? "Nessuna misura per questi filtri." : "Seleziona almeno una serie."}</p> : <>
        <svg className={styles.explorerChart} viewBox="0 0 600 270" onPointerDown={moveCursor} onPointerMove={event => {
          if (event.pointerType === "mouse" || event.buttons) moveCursor(event);
        }} aria-label="Grafico comparativo della potenza">
          {[0, 1, 2, 3, 4].map(tick => <g key={tick}>
            <path d={`M45 ${20 + tick * 54}H580`} stroke="#456358" />
            <text x="40" y={24 + tick * 54} textAnchor="end">{kw.format(max * (4 - tick) / 4000)}</text>
            <text x={x(start + tick * step)} y="258" textAnchor="middle">{clock(start + tick * step)}</text>
          </g>)}
          <text x="6" y="12">kW</text>
          {lines.map(({ key, points }) => <path key={key} fill="none" stroke={colors[key]} strokeWidth="2"
            d={points.map((point, index) => {
              const previous = points[index - 1];
              const joins = previous && point.minute >= previous.minute && point.t - previous.t <= 25000;
              return `${joins ? "L" : "M"}${x(point.minute).toFixed(1)} ${(236 - point.w / max * 216).toFixed(1)}`;
            }).join(" ")} />)}
          {cursor !== null && <path d={`M${x(cursor)} 20V236`} stroke="#eee" strokeDasharray="4 4" />}
        </svg>
        <label className={styles.chartCursor}>Ora <output>{cursor === null ? "—" : clock(cursor)}</output>
          <input type="range" min={start} max={end} value={cursor ?? start} onChange={event => setCursor(Number(event.target.value))} />
        </label>
        {cursor !== null && <ul className={styles.chartValues}>{lines.map(({ key, label, points }) => {
          const point = points.reduce((nearest, item) => !nearest || Math.abs(item.minute - cursor) < Math.abs(nearest.minute - cursor) ? item : nearest, null);
          return <li key={key}><span>{label}</span><strong>{point && Math.abs(point.minute - cursor) <= 0.5 ? `${kw.format(point.w / 1000)} kW` : "—"}</strong></li>;
        })}</ul>}
      </>}
    <EnergyNav current="charts" />
  </main>;
}
