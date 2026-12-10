"use client";

import { useEffect, useState } from "react";
import styles from "./energy.module.css";
import { useEnergyCloud } from "./use-energy-cloud";
import PlantFlow from "./plant-flow";
import EnergyNav from "./energy-nav";

const powerFields = ["pv_power_w", "load_power_w", "grid_import_w", "grid_export_w"];
const timestampFormat = new Intl.DateTimeFormat("it-IT", {
  dateStyle: "medium", timeStyle: "medium", timeZone: "Europe/Rome"
});
const mobileTimestampFormat = new Intl.DateTimeFormat("it-IT", {
  dateStyle: "short", timeStyle: "medium", timeZone: "Europe/Rome"
});
const weatherTests = {
  clear: ["Sereno", "clear", "day"], partly: ["Parzialmente nuvoloso", "partly", "day"],
  cloudy: ["Coperto", "cloudy", "day"], rain: ["Pioggia", "rain", "day"],
  storm: ["Temporale", "storm", "day"], fog: ["Nebbia", "fog", "day"],
  snow: ["Neve", "snow", "day"], night: ["Notte serena", "clear", "night"],
  nightCloudy: ["Coperto di notte", "cloudy", "night"], nightRain: ["Pioggia di notte", "rain", "night"],
  nightSnow: ["Neve di notte", "snow", "night"], nightStorm: ["Temporale di notte", "storm", "night"],
  nightFog: ["Nebbia di notte", "fog", "night"]
};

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

export default function EnergyPage() {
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
  return <EnergyDashboard key={cloud.session?.user?.id ?? "local"} cloud={cloud} />;
}

function EnergyDashboard({ cloud }) {
  const [snapshot, setSnapshot] = useState(null);
  const [weather, setWeather] = useState(null);
  const [weatherTest, setWeatherTest] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const remote = cloud.reading?.sample;
  const sample = remote ?? snapshot;
  const measurements = sample?.measurements ?? {};
  const stale = remote && Date.now() - Date.parse(remote.sample_timestamp) > 30000;
  const selectedWeather = weatherTests[weatherTest];
  const sceneWeather = selectedWeather
    ? {label: selectedWeather[0], scene: selectedWeather[1], phase: selectedWeather[2], simulated: true}
    : weather;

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
      <header className={styles.intro}>
        <div>
          <p>ESYY ENERGY</p>
          <h1>Energia di casa</h1>
        </div>
      </header>
      {cloud.authError && <p className={styles.error} role="alert">{cloud.authError}</p>}
      <section className={styles.hero} aria-labelledby="plant-heading">
        <header className={styles.mobileHeader}>
          <h1><span className={styles.energyLogo} aria-hidden="true" />ESYY Energy</h1>
          {sample && <time dateTime={sample.sample_timestamp} data-stale={Boolean(stale)}>
            {mobileTimestampFormat.format(new Date(sample.sample_timestamp))}
          </time>}
        </header>
        <div className={styles.heroHeader}>
          <h2 id="plant-heading">Flusso dell’energia</h2>
          <div className={styles.status} aria-live="polite" data-stale={Boolean(stale)}>
            {remote ? (stale ? "Ultima misura non recente" : "In aggiornamento") : snapshot ? "Campione importato" : "Nessun dato disponibile"}
          </div>
        </div>
        <p className={styles.context}>
          {sample
            ? <>Ultima misura <time dateTime={sample.sample_timestamp}>{timestampFormat.format(new Date(sample.sample_timestamp))}</time> · ora italiana</>
            : "Le misure compaiono quando arriva un campione."}
        </p>
        <PlantFlow measurements={measurements} current={remote && !stale}
          timestamp={remote?.sample_timestamp} weather={sceneWeather} tesla={cloud.tesla}
          pvCandidate={sample?.mapping?.pv_status === "candidate"} />
      </section>
      <div className={styles.actions}>
        {cloud.configured && <button type="button" disabled={cloud.pending} onClick={cloud.signOut}>Esci</button>}
      </div>
      <details className={styles.weatherDiagnostic} onToggle={(event)=>{if(!event.currentTarget.open)setWeatherTest("");}}>
        <summary>Prova meteo</summary>
        <label>Condizione della scena <select value={weatherTest} onChange={(event)=>setWeatherTest(event.target.value)}>
          <option value="">Meteo reale</option>
          {Object.entries(weatherTests).map(([key,[label]])=><option key={key} value={key}>{label}</option>)}
        </select></label>
      </details>
      <section className={styles.import}>
        <div>
          <h2>Apri una lettura Afore</h2>
          <p>Seleziona il file `afore_latest.json` generato sul mini PC. Il file resta nel browser.</p>
        </div>
        <label className={styles.choose} htmlFor="energy-file">{busy ? "Importazione…" : "Apri file Afore"}</label>
        <input id="energy-file" className={styles.file} type="file" accept=".json,application/json" disabled={busy} onChange={importSample} />
        {error && <p className={styles.error} role="alert">{error}</p>}
      </section>
      <EnergyNav current="energy" />
    </div>
  );
}
