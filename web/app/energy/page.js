"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./energy.module.css";
import { useEnergyCloud } from "./use-energy-cloud";
import PlantFlow from "./plant-flow";
import EnergyDetails from "./energy-details";
import EnergyCharts from "./energy-charts";
import {PcBadge} from "./pc/status";
import EnergyNav from "./energy-nav";

const powerFields = ["pv_power_w", "load_power_w", "grid_import_w", "grid_export_w"];
const mobileTimestampFormat = new Intl.DateTimeFormat("it-IT", {
  dateStyle: "short", timeStyle: "medium", timeZone: "Europe/Rome"
});
function readSample(raw) {
  const data = JSON.parse(raw);
  if (data?.schema_version !== 1 || data.source !== "afore_solarman_v5" ||
      !Number.isFinite(Date.parse(data.sample_timestamp))) {
    throw new Error("Seleziona un campione di telemetria Afore valido.");
  }
  for (const key of powerFields) {
    const value = data.measurements?.[key];
    if (value !== null && !Number.isFinite(value)) {
      throw new Error("Il file contiene misure mancanti o non valide.");
    }
  }
  return data;
}

export default function EnergyPage({ charts = false }) {
  const cloud = useEnergyCloud();
  const allowed = cloud.reading?.state === "ready" || cloud.reading?.state === "empty";
  if (cloud.configured && (!cloud.session || !allowed)) {
    let message = "Accedi con un account Google autorizzato per visualizzare le misure.";
    if (!cloud.ready) message = "Controllo della sessione…";
    else if (cloud.session) {
      if (cloud.reading?.state === "denied") message = "Questo account Google non è autorizzato per l’impianto.";
      else if (cloud.reading?.state === "error") message = "Impossibile verificare l’accesso. Nuovo tentativo in corso.";
      else message = "Verifica dell’accesso all’impianto…";
    }
    return (
      <div className={styles.signIn} lang="it" data-energy-shell>
        <p className={styles.brand}>ESYY ENERGY</p>
        <h1>Accedi a ESYY Energy</h1>
        <p role="status">{message}</p>
        {cloud.ready && <button type="button" className={styles.choose} disabled={cloud.pending}
          onClick={cloud.session ? cloud.signOut : cloud.signIn}>{cloud.session ? "Esci" : "Accedi con Google"}</button>}
        {cloud.authError && <p role="alert">{cloud.authError}</p>}
      </div>
    );
  }
  if (charts) return <EnergyCharts />;
  return <EnergyDashboard key={cloud.session?.user?.id ?? "local"} cloud={cloud} />;
}

function EnergyDashboard({ cloud }) {
  const [snapshot, setSnapshot] = useState(null);
  const [weather, setWeather] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fileInput = useRef(null);
  const remote = cloud.reading?.sample;
  const sample = remote ?? snapshot;
  const measurements = sample?.measurements ?? {};
  const stale = remote && Date.now() - Date.parse(remote.sample_timestamp) > 30000;
  useEffect(() => {
    const orientation = window.screen.orientation;
    if (!window.matchMedia("(pointer: coarse)").matches || !orientation?.lock) return;
    let active = true;
    let locked = false;
    orientation.lock("portrait-primary").then(() => {
      if (active) locked = true;
      else orientation.unlock?.();
    }).catch(() => {});
    return () => {
      active = false;
      if (locked) orientation.unlock?.();
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    async function refreshWeather() {
      if (document.visibilityState === "hidden") return;
      try {
        const response = await fetch("/api/energy-weather", { signal: controller.signal });
        const conditions = response.ok ? await response.json() : null;
        if (!controller.signal.aborted) setWeather(conditions);
      } catch {
        if (!controller.signal.aborted) setWeather(null);
      }
    }
    refreshWeather();
    const timer = setInterval(refreshWeather, 15 * 60 * 1000);
    document.addEventListener("visibilitychange", refreshWeather);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshWeather);
    };
  }, []);

  async function importSample(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      if (file.size > 64 * 1024) throw new Error("Il file supera il limite di 64 KiB.");
      setSnapshot(readSample(await file.text()));
    } catch (failure) {
      setError(failure instanceof SyntaxError ? "Il file non contiene JSON valido." : failure.message);
    } finally {
      input.value = "";
      setBusy(false);
    }
  }

  return (
    <div className={styles.page} lang="it" data-energy-shell data-energy-dashboard>
      <p className={styles.portraitNotice}>Ruota il telefono in verticale per vedere la schermata Energia.</p>
      <section className={styles.hero} aria-label="Flusso dell’energia">
        <header className={styles.mobileHeader}>
          <span className={styles.energyLogo} role="img" aria-label="ESYY Energy" />
          {cloud.session&&<PcBadge/>}
          <div className={styles.sceneMeta}>
            {sample && <time dateTime={sample.sample_timestamp} data-stale={Boolean(stale)}>
              {mobileTimestampFormat.format(new Date(sample.sample_timestamp))}
            </time>}
            {weather && <span>{weather.place} · {weather.label} · {weather.degrees} °C</span>}
          </div>
        </header>
        <PlantFlow measurements={measurements} current={remote && !stale}
          timestamp={remote?.sample_timestamp} weather={weather} tesla={cloud.tesla}
          lastJaecoo={cloud.reading?.lastJaecoo} onSelect={setDetail} />
      </section>
      {detail && <div className={styles.portraitDetails}><EnergyDetails area={detail} onClose={() => setDetail(null)}
        sample={sample} tesla={cloud.tesla} historical={Boolean(cloud.session)} /></div>}
      <input ref={fileInput} type="file" accept=".json,application/json" hidden disabled={busy} onChange={importSample} />
      <EnergyNav current="energy" actions={[
        { label: busy ? "Importazione…" : "Importa file Afore", disabled: busy, run: () => fileInput.current.click() },
        ...(cloud.configured ? [{ label: "Esci", disabled: cloud.pending, run: cloud.signOut }] : [])
      ]} status={error || cloud.authError} />
    </div>
  );
}
