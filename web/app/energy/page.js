"use client";

import { useState } from "react";
import Link from "next/link";
import styles from "./energy.module.css";
import { useEnergyCloud } from "./use-energy-cloud";

const metrics = [
  ["load_power_w", "Consumo", "Potenza assorbita dalla casa"],
  ["grid_import_w", "Prelievo", "Potenza in ingresso dalla rete"],
  ["grid_export_w", "Immissione", "Potenza in uscita verso la rete"]
];
const watts = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 0 });
const timestampFormat = new Intl.DateTimeFormat("it-IT", {
  dateStyle: "medium", timeStyle: "medium", timeZone: "Europe/Rome"
});

function readSample(raw) {
  const data = JSON.parse(raw);
  if (data?.schema_version !== 1 || data.source !== "afore_solarman_v5" ||
      !Number.isFinite(Date.parse(data.sample_timestamp))) {
    throw new Error("Seleziona un campione di telemetria Afore valido.");
  }
  for (const key of ["pv_power_w", ...metrics.map(([key]) => key)]) {
    const value = data.measurements?.[key];
    if (value !== null && !Number.isFinite(value)) {
      throw new Error("Il file contiene misure mancanti o non valide.");
    }
  }
  return data;
}

function Power({ value }) {
  return value == null ? <span>—</span> : <>{watts.format(value)} <span>W</span></>;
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
      <div className={styles.signIn} lang="it">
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
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const remote = cloud.reading?.sample;
  const sample = remote ?? snapshot;
  const measurements = sample?.measurements ?? {};
  const stale = remote && Date.now() - Date.parse(remote.sample_timestamp) > 30000;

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
    <div className={styles.page} lang="it">
      <header className={styles.intro}>
        <div>
          <p>ESYY ENERGY</p>
          <h1>Energia di casa</h1>
        </div>
        <Link href="/ems">Impostazioni EMS <span aria-hidden="true">↗</span></Link>
      </header>
      {cloud.configured && <section className={styles.import} aria-label="Accesso alla telemetria">
        <div>
          <h2>Telemetria privata</h2>
          <p>{remote ? "La pagina controlla ogni 5 secondi se è arrivata una nuova misura." : "In attesa del primo campione."}</p>
          {cloud.authError && <p className={styles.error} role="alert">{cloud.authError}</p>}
        </div>
        {cloud.ready && <button type="button" className={styles.choose} disabled={cloud.pending}
          onClick={cloud.session ? cloud.signOut : cloud.signIn}>{cloud.session ? "Esci" : "Accedi con Google"}</button>}
      </section>}
      <section className={styles.hero} aria-label="Produzione fotovoltaica">
        <div className={styles.status} aria-live="polite">
          {remote ? (stale ? "Ultimo dato · non recente" : "Ultimo dato da Supabase") : snapshot ? "Campione importato" : "Nessun dato disponibile"}
        </div>
        <h2>Produzione fotovoltaica</h2>
        <p className={styles.production}><Power value={measurements.pv_power_w} /></p>
        <p className={styles.context}>
          {sample
            ? <>Acquisizione <time dateTime={sample.sample_timestamp}>{timestampFormat.format(new Date(sample.sample_timestamp))}</time> · ora italiana</>
            : "Le misure compaiono quando arriva un campione."}
        </p>
        {sample?.mapping?.pv_status === "candidate" && <p className={styles.context}>Misura FV da validare.</p>}
      </section>
      <section className={styles.metrics} aria-label="Consumo e rete">
        {metrics.map(([key, title, caption]) => (
          <article className={styles.card} key={key}>
            <h2>{title}</h2>
            <p className={styles.value}><Power value={measurements[key]} /></p>
            <p className={styles.caption}>{caption}</p>
          </article>
        ))}
      </section>
      <section className={styles.import}>
        <div>
          <h2>Apri una lettura Afore</h2>
          <p>Seleziona il file `afore_latest.json` generato sul mini PC. Il file resta nel browser.</p>
        </div>
        <label className={styles.choose} htmlFor="energy-file">{busy ? "Importazione…" : "Scegli file JSON"}</label>
        <input id="energy-file" className={styles.file} type="file" accept=".json,application/json" disabled={busy} onChange={importSample} />
        {error && <p className={styles.error} role="alert">{error}</p>}
      </section>
    </div>
  );
}
