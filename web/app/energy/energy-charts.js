"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { series, summarize } from "./energy-details";
import { homeSeries } from "../../lib/net-home.mjs";
import { readHomeCharges, energyDate, readEnergyDay, readEnergyTotals } from "./use-energy-cloud";
import EnergyNav from "./energy-nav";
import styles from "./energy.module.css";

const colors = { solar: "#ffcb68", home: "#81e8ba", netHome: "#ff906b", grid: "#87caff", export: "#eea3d8", battery: "#c5a5ff", batteryCharge: "#ffc4a0", climate: "#d0e97a", heatPump: "#ffb154", airConditioner: "#44ddff", soc: "#f4a8f3", jaecoo: "#b7f5ea" };
const dailyOnly = new Set(["heatPump", "airConditioner"]);
const windows = { day: [0, 1440], morning: [0, 720], afternoon: [720, 1440] };
const hour = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Rome", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const kw = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2 });
const monthLabel = new Intl.DateTimeFormat("it-IT", { month: "short", timeZone: "UTC" });
const gridAlertKw = 6;
const seriesPreference = "esyy-energy-chart-series-v1";

function minuteOfDay(t) {
  const [hours, minutes, seconds] = hour.format(t).split(":").map(Number);
  return hours * 60 + minutes + seconds / 60;
}

function clock(value) {
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
}

export default function EnergyCharts() {
  const [day, setDay] = useState(energyDate);
  const [range, setRange] = useState("day");
  const [period, setPeriod] = useState("day");
  const [selected, setSelected] = useState(["solar", "home", "grid"]);
  const [cursor, setCursor] = useState(null);
  const [reading, setReading] = useState(null);
  const [zoom, setZoom] = useState(null);
  const pinch = useRef(null);
  const pan = useRef(null);
  const query = range === "month" ? day.slice(0, 7) : range === "year" ? day.slice(0, 4) : day;
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(seriesPreference));
      if (Array.isArray(saved)) setSelected([...new Set(saved.filter(key => Object.hasOwn(colors, key)))]);
    } catch {
      // The chart remains usable when browser storage is unavailable.
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const request = range === "day" ? readEnergyDay(controller.signal, query) : readEnergyTotals(controller.signal, query, range);
    request.then(rows => {
      if (!controller.signal.aborted) setReading({ query, range, rows });
    }).catch(() => {
      if (!controller.signal.aborted) setReading({ query, range, error: true });
    });
    return () => controller.abort();
  }, [query, range]);
  const showNet=selected.includes("netHome");
  const [charges,setCharges]=useState(null);
  useEffect(()=>{
    if(!showNet)return;
    const controller=new AbortController();
    readHomeCharges(controller.signal,query,range).then(data=>{
      if(!controller.signal.aborted)setCharges({query,range,data});
    }).catch(()=>{if(!controller.signal.aborted)setCharges({query,range,error:true});});
    return ()=>controller.abort();
  },[showNet,query,range]);
  const extra=showNet&&charges?.query===query&&charges.range===range?charges:null;
  const raw = reading?.query === query && reading.range === range ? reading : null;
  const active=useMemo(()=>raw?.rows&&extra?.data?
    {...raw,rows:homeSeries(raw.rows,extra.data,range)}:raw,[raw,extra,range]);
  const daily = range === "day";
  const [year, month] = day.split("-").map(Number);
  const domain = daily ? windows[period] : [0.5, (range === "month" ? new Date(Date.UTC(year, month, 0)).getUTCDate() : 12) + 0.5];
  const [start, end] = zoom ?? domain;
  const unit = daily ? "kW" : "kWh";
  const labelAt = value => daily ? clock(value) : range === "month"
    ? String(Math.min(Math.floor(domain[1]), Math.max(1, Math.round(value))))
    : monthLabel.format(new Date(Date.UTC(year, Math.min(12, Math.max(1, Math.round(value))) - 1, 1)));
  const lines = useMemo(() => selected.filter(key => daily || !dailyOnly.has(key)).map(key => {
    if (key === "soc") {
      const points = (active?.rows ?? []).flatMap(row => {
        const value = daily ? row.measurements?.battery_soc_pct : row.measurements?.soc;
        if (!Number.isFinite(value) || value < 0 || value > 100) return [];
        const t = Date.parse(row.sample_timestamp);
        const minute = daily ? minuteOfDay(t) : Number(row.bucket.slice(range === "month" ? 8 : 5, range === "month" ? 10 : 7));
        return [{ t, minute, value }];
      });
      return { key, label: daily ? "Batteria · carica residua" : "Batteria · carica residua media", points };
    }
    const [label, field, sign = 1] = series[key];
    const points = !active?.rows ? [] : daily ? summarize(active.rows, field, sign).points
      .map(point => ({ ...point, minute: minuteOfDay(point.t), value: point.w / 1000 }))
      : active.rows.flatMap(row => {
        const value = row.measurements?.[key];
        const bucket = Number(row.bucket.slice(range === "month" ? 8 : 5, range === "month" ? 10 : 7));
        return Number.isFinite(value) ? [{ minute: bucket, value }] : [];
      });
    return { key, label, points };
  }), [active, selected, daily, range]);
  const showSoc = lines.some(line => line.key === "soc" && line.points.length);
  const showEnergy = lines.some(line => line.key !== "soc" && line.points.length);
  const max = Math.max(1, ...lines.filter(line => line.key !== "soc").map(line => line.points.reduce((peak, point) =>
    point.minute >= start && point.minute <= end ? Math.max(peak, point.value) : peak, 0)));
  const x = minute => 45 + (minute - start) / (end - start) * 535;
  const step = (end - start) / 4;
  const zoomed = end - start < domain[1] - domain[0] - 0.01;
  const gridPeaks = useMemo(() => {
    const peaks = [];
    let peak = null;
    let previous = null;
    for (const point of daily ? lines.find(line => line.key === "grid")?.points ?? [] : []) {
      if (peak && (point.value <= gridAlertKw || point.t - previous.t > 25000)) {
        peaks.push(peak);
        peak = null;
      }
      if (point.value > gridAlertKw && (!peak || point.value > peak.value)) peak = point;
      previous = point;
    }
    if (peak) peaks.push(peak);
    return peaks;
  }, [daily, lines]);
  const visiblePeaks = gridPeaks.filter(point => point.minute >= start && point.minute <= end);
  const recentPeak = gridPeaks.findLast(point => point.minute >= domain[0] && point.minute <= domain[1]);

  function moveCursor(event) {
    if (pinch.current) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const relative = ((event.clientX - bounds.left) / bounds.width * 600 - 45) / 535;
    setCursor(start + Math.max(0, Math.min(1, relative)) * (end - start));
  }

  function resetView() {
    pan.current = null;
    setZoom(null);
    setCursor(null);
  }

  function toggleSeries(key) {
    const next = selected.includes(key) ? selected.filter(item => item !== key) : [...selected, key];
    setSelected(next);
    try {
      localStorage.setItem(seriesPreference, JSON.stringify(next));
    } catch {
      // This selection still applies until the chart is closed.
    }
  }

  function setWindow(anchor, fraction, span) {
    const width = Math.min(domain[1] - domain[0], Math.max(daily ? 5 : 2, span));
    const left = Math.max(domain[0], Math.min(domain[1] - width, anchor - width * fraction));
    setZoom([left, left + width]);
    setCursor(null);
  }

  function pinchPosition(event) {
    const [left, right] = Array.from(event.touches);
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      distance: Math.abs(left.clientX - right.clientX),
      fraction: Math.max(0, Math.min(1, (((left.clientX + right.clientX) / 2 - bounds.left) / bounds.width * 600 - 45) / 535)),
    };
  }

  return <main className={styles.explorer} data-energy-shell>
    <h1>Grafici energia</h1>
    {selected.includes("solar") && active?.rows?.some(row => row.estimatedSolar) &&
      <small>Produzione FV in parte stimata dai flussi energetici dell’11 e 12 dicembre 2026.</small>}
    <div className={styles.chartFilters}>
      <label>Periodo <select value={range} onChange={event => { setRange(event.target.value); resetView(); }}>
        <option value="day">Giornaliero</option><option value="month">Mensile</option><option value="year">Annuale</option>
      </select></label>
      {range === "year" ? <label>Anno <select value={year} onChange={event => {
        setDay(event.target.value + "-01-01");
        resetView();
      }}>{Array.from({ length: Number(energyDate().slice(0,4)) - 2019 }, (_, index) => 2020 + index)
        .reverse().map(value => <option key={value}>{value}</option>)}</select></label> :
      <label>{daily ? "Giorno" : "Mese"} <input
        type={daily ? "date" : "month"}
        value={daily ? day : day.slice(0,7)}
        max={daily ? energyDate() : energyDate().slice(0,7)}
        onChange={event => {
        const value = event.target.value;
        if (!value) return;
        setDay(daily ? value : value + "-01");
        resetView();
      }} /></label>}
      {daily && <label>Fascia oraria <select value={period} onChange={event => { setPeriod(event.target.value); resetView(); }}>
        <option value="day">Giornata</option><option value="morning">00:00–12:00</option><option value="afternoon">12:00–24:00</option>
      </select></label>}
    </div>
    {!active ? <p role="status">Caricamento…</p> : active.error ? <p role="alert">Impossibile leggere lo storico.</p>
      : !lines.some(line => line.points.length) ? <p>{selected.length ? "Nessuna misura per questi filtri." : "Seleziona almeno una serie."}</p> : <>
        <div className={styles.chartZoom} aria-label="Zoom grafico">
          <button type="button" aria-label="Ingrandisci" onClick={() => setWindow(cursor ?? (start + end)/2, .5, (end - start)/2)}>+</button>
          <button type="button" aria-label="Riduci" disabled={!zoomed} onClick={() => setWindow((start+end)/2, .5, (end-start)*2)}>−</button>
          <button type="button" aria-label="Sposta verso prima" disabled={!zoomed || start<=domain[0]} onClick={() => setWindow(start-step*2, 0, end-start)}>←</button>
          <button type="button" aria-label="Sposta verso dopo" disabled={!zoomed || end>=domain[1]-0.01} onClick={() => setWindow(start+step*2, 0, end-start)}>→</button>
          <button type="button" disabled={!zoomed} onClick={resetView}>Azzera zoom</button>
        </div>
        {recentPeak && <div className={styles.chartZoom}>
          <button type="button" onClick={() => setWindow(recentPeak.minute, .5, 6)}>
            Ultimo superamento · {recentPeak.value.toLocaleString("it-IT",{maximumFractionDigits:3})} kW · {hour.format(recentPeak.t)}
          </button>
        </div>}
        <svg className={styles.explorerChart} data-zoomed={zoomed} viewBox="0 0 600 310" onPointerDown={event => {
          if (!zoomed || !event.isPrimary) return moveCursor(event);
          pan.current = { id:event.pointerId, x:event.clientX, start, span:end-start };
          if (event.pointerType === "mouse") event.currentTarget.setPointerCapture(event.pointerId);
        }} onPointerMove={event => {
          if (pinch.current) return;
          const drag = pan.current;
          if (drag?.id === event.pointerId) {
            const dx = event.clientX - drag.x;
            if (Math.abs(dx) > 4 || drag.moved) {
              drag.moved = true;
              const width = event.currentTarget.getBoundingClientRect().width * 535 / 600;
              setWindow(drag.start - dx / width * drag.span, 0, drag.span);
            }
          } else if (event.pointerType === "mouse") moveCursor(event);
        }} onPointerUp={event => {
          if (pan.current?.id !== event.pointerId) return;
          if (!pan.current.moved) moveCursor(event);
          pan.current = null;
        }} onPointerCancel={() => { pan.current = null; }} onLostPointerCapture={event => {
          if (pan.current?.id === event.pointerId) pan.current = null;
        }} onTouchStart={event => {
          if (event.touches.length !== 2) return;
          pan.current = null;
          const {distance,fraction} = pinchPosition(event);
          pinch.current = {distance, anchor:start + fraction*(end-start), span:end-start};
        }} onTouchMove={event => {
          if (event.touches.length !== 2 || !pinch.current) return;
          const {distance,fraction} = pinchPosition(event);
          if (distance > 4) setWindow(pinch.current.anchor, fraction, pinch.current.span * pinch.current.distance / distance);
        }} onTouchEnd={() => { pinch.current = null; }} onTouchCancel={() => { pinch.current = null; }}
          aria-label={daily ? "Grafico della potenza" : "Grafico dell’energia"}>
          <defs><clipPath id="energy-plot"><rect x="45" y="20" width="535" height="256"/></clipPath></defs>
          {[0, 1, 2, 3, 4].map(tick => <g key={tick}>
            <path d={`M45 ${20 + tick * 64}H580`} stroke="#456358" />
            {showEnergy && <text x="40" y={24 + tick * 64} textAnchor="end">{kw.format(max * (4 - tick) / 4)}</text>}
            {showSoc && <text x="583" y={24 + tick * 64} textAnchor="start" style={{ fill: colors.soc }}>{100 - tick * 25}</text>}
            <text x={x(start + tick * step)} y="300" textAnchor="middle">{labelAt(start + tick * step)}</text>
          </g>)}
          {showEnergy && <text x="6" y="12">{unit}</text>}
          {showSoc && <text x="585" y="12" style={{ fill: colors.soc }}>%</text>}
          <g clipPath="url(#energy-plot)">
          {visiblePeaks.length > 0 && <path d={`M45 ${276-gridAlertKw/max*256}H580`} stroke="#ffac85" strokeDasharray="5 4" opacity=".8" />}
          {lines.map(({ key, points }, lineIndex) => daily || key === "soc" ? <g key={key}><path fill="none" stroke={colors[key]} strokeWidth="2"
            d={points.map((point, index) => {
              const previous = points[index - 1];
              const joins = previous && (daily ? point.minute >= previous.minute && point.t - previous.t <= 25000 : point.minute - previous.minute === 1);
              return `${joins ? "L" : "M"}${x(point.minute).toFixed(1)} ${(276 - point.value / (key === "soc" ? 100 : max) * 256).toFixed(1)}`;
            }).join(" ")} />{!daily && points.map(point => <circle key={point.minute} cx={x(point.minute)}
              cy={276 - point.value / 100 * 256} r="3" fill={colors.soc} />)}</g> : points.filter(point=>point.minute>=start && point.minute<=end).map(point => {
              const width = Math.min(24, 400 / ((end-start)*lines.length));
              const height = point.value / max * 256;
              return <rect key={key+point.minute} x={x(point.minute) + (lineIndex - lines.length/2)*width}
                y={276-height} width={width*.86} height={height} fill={colors[key]}/>;
            }))}
          {visiblePeaks.map(point => <circle key={point.t} cx={x(point.minute)} cy={Math.max(23,276-point.value/max*256)}
            r="3.5" fill="#ffac85" stroke="#102b24" strokeWidth="1"><title>{hour.format(point.t)} · {point.value.toLocaleString("it-IT",{maximumFractionDigits:3})} kW</title></circle>)}
          {cursor !== null && <path d={`M${x(cursor)} 20V276`} stroke="#eee" strokeDasharray="4 4" />}
          </g>
        </svg>
        {!daily && <p className={styles.chartCoverage}>Energia stimata dai campioni disponibili. Le interruzioni nella raccolta riducono i totali.</p>}
        <label className={styles.chartCursor}>{daily ? "Ora" : range === "month" ? "Giorno" : "Mese"} <output>{cursor === null ? "—" : labelAt(cursor)}</output>
          <input type="range" min={start} max={end} step={daily ? .25 : .1} value={cursor ?? start} onChange={event => setCursor(Number(event.target.value))} />
        </label>
        {cursor !== null && <ul className={styles.chartValues}>{lines.map(({ key, label, points }) => {
          const point = points.reduce((nearest, item) => !nearest || Math.abs(item.minute - cursor) < Math.abs(nearest.minute - cursor) ? item : nearest, null);
          return <li key={key}><span>{label}</span><strong>{point && Math.abs(point.minute - cursor) <= 0.5 ? `${kw.format(point.value)} ${key === "soc" ? "%" : unit}` : "—"}</strong></li>;
        })}</ul>}
      </>}
    {!daily && selected.some(k=>dailyOnly.has(k)) && <small>Per mese e anno seleziona Clima · totale. Le due utenze sono separate nella vista giornaliera.</small>}
    {showNet&&<small>{extra?.error?"Solo casa non disponibile. Errore lettura Tesla.":!extra?"Caricamento consumi separati…":
      "Solo casa · stima al netto dei carichi misurati. I carichi senza misura restano nel totale."+
      (daily?"":" Tesla conteggiata nel periodo di inizio delle sessioni domestiche registrate.")}</small>}
    <div className={styles.chartSeries} aria-label="Serie da confrontare">
      {Object.entries(colors).filter(([key]) => daily || !dailyOnly.has(key)).map(([key, color]) => <button key={key} type="button" style={{ "--series": color }}
        aria-pressed={selected.includes(key)} onClick={() => toggleSeries(key)}>{key === "soc" ? "Batteria %" : series[key][0]}</button>)}
    </div>
    <EnergyNav current="charts" />
  </main>;
}
