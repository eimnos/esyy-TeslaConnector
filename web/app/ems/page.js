"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useEnergyCloud, readEmsPanel, submitEmsChange } from "../energy/use-energy-cloud";
import styles from "./panel.module.css";
import EnergyNav from "../energy/energy-nav";
import { MAX_BACKUP_BYTES, parseBackup, inspectBackup } from "../../lib/ems-backup.mjs";

export default function EmsPage() {
  const cloud = useEnergyCloud();
  const authorized = cloud.session && ["ready", "empty"].includes(cloud.reading?.state);
  return <main className={styles.page} data-energy-shell lang="it">
    <header><small>ESYY ENERGY · AFORE AF6K-SLP</small><h1>Gestione energia</h1></header>
    {authorized ? <Panel key={cloud.session.user.id} /> : <Link href="/energy">Accedi da Energia per gestire l’inverter</Link>}
    <details><summary>Analizza un backup locale</summary><Backup /></details>
    <EnergyNav current="ems" />
  </main>;
}

const date = new Intl.DateTimeFormat("it-IT", { dateStyle: "short", timeStyle: "medium", timeZone: "Europe/Rome" });
const outcomes = { pending: "In attesa", processing: "Verifica in corso", verified: "Verificata",
  failed: "Esito da verificare", conflict: "Configurazione cambiata o incompatibile", expired: "Scaduta" };

function Panel() {
  const [panel, setPanel] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    let timer;
    async function update() {
      try {
        const next = await readEmsPanel();
        if (active) setPanel(next);
      } catch {
        if (active) setPanel(false);
      }
      if (active) timer = setTimeout(update, 10000);
    }
    update();
    return () => { active = false; clearTimeout(timer); };
  }, [refresh]);
  if (!panel) return <p role="status">{panel === false ? "Lettura EMS indisponibile. Nuovo tentativo tra 10 secondi." : "Lettura inverter…"}</p>;
  const { snapshot, requests } = panel;
  const h = snapshot.holding;
  const report = inspectBackup(snapshot);
  const enabled = Boolean(h[207] & 16);
  const stamp = Date.parse(snapshot.timestamp);
  const stale = Math.abs(Date.now() - stamp) > 180000;
  const used = requests.some(row => Date.parse(row.snapshot) === stamp);
  const compatible = h[206] === 0 && [11, 27].includes(h[207]) && h[2500] === 0;
  async function change() {
    const action = enabled ? "Disattivare" : "Attivare";
    if (!window.confirm(action + " la carica programmata dalla rete? Prima fascia " + report.firstAcSlot +
      ". L’attivazione può comportare acquisti di energia e cambiare la priorità di autoconsumo.")) return;
    setBusy(true);
    setError("");
    try {
      await submitEmsChange(snapshot.timestamp, !enabled);
      setRefresh(value => value + 1);
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }
  return <>
    <section className={styles.overview}>
      <small>Modalità inverter</small>
      <h2>{h[2500] === 0 ? "Autoconsumo" : report.mode}</h2>
      <span>{stale ? "Lettura scaduta" : "Ultima lettura"} · {date.format(stamp)}</span>
    </section>
    <section>
      <h2>Carica da rete AC</h2>
      <dl>
        <div><dt>Programmazione</dt><dd>{enabled ? "Attiva" : "Disattivata"}</dd></div>
        {report.schedules[0].slots.slice(0, 3).map(slot => <div key={slot.number}>
          <dt>Fascia {slot.number}</dt><dd>{slot.start} – {slot.end}</dd></div>)}
        {report.parameters.slice(0, 2).map(p => <div key={p.address}><dt>{p.label}</dt><dd>{p.percent ?? "—"} %</dd></div>)}
      </dl>
      <button onClick={change} disabled={busy || stale || used || !compatible}>
        {used ? "Attendi la prossima lettura" : enabled ? "Disattiva programmazione" : "Attiva programmazione"}
      </button>
      <p role="status">{error || (busy ? "Invio…" : "ESYY-PC aggiorna la lettura ogni due minuti.")}</p>
    </section>
    <details><summary>Altre funzioni EMS · sola lettura</summary>
      <dl>{[["Carica forzata", 5], ["Scarica forzata", 6], ["Blocco scarica", 16]].map(([label, bit]) =>
        <div key={bit}><dt>{label}</dt><dd>{((h[206] * 65536 + h[207]) & (1 << bit)) ? "Attivo" : "Disattivo"}</dd></div>)}
        {report.parameters.slice(2, 4).map(p => <div key={p.address}><dt>{p.label}</dt><dd>{p.percent ?? "—"} %</dd></div>)}
      </dl>
      <p>Interpretazione secondo il protocollo Afore v1.4. Scrittura da validare sul firmware installato.</p>
    </details>
    <details open><summary>Ultime richieste</summary>
      {!requests.length && <p>Nessuna modifica dall’app.</p>}
      {requests.map(row => <p key={row.created_at}>{date.format(new Date(row.created_at))} · AC {row.enabled ? "ON" : "OFF"} · {outcomes[row.status]}</p>)}
    </details>
    <a download="afore-ems.json" href={"data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(snapshot))}>Scarica backup parziale</a>
  </>;
}

function Backup() {
  const [backup, setBackup] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function load(event) {
    const file = event.target.files?.[0];
    setBackup(null); setError("");
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error("Backup troppo grande (massimo 256 KiB).");
      setBackup(parseBackup(await file.text()));
    } catch (e) { setError(e instanceof SyntaxError ? "Il file non contiene JSON valido." : e.message); }
    finally { setBusy(false); }
  }
  const report = backup ? inspectBackup(backup) : null;
  return <div className="page-grid" lang="it" data-energy-shell>
    <section className="section-header">
      <h1>ESYY Energy · Configurazione EMS</h1>
      <p>Afore AF6K-SLP · Analisi offline del backup · Sola lettura</p>
    </section>
    <section className="status-card">
      <h2>Compatibilità firmware non verificata</h2>
      <p>Le associazioni dei registri sono state confrontate con il documento Afore v1.4.
        Non attestano la compatibilità con il firmware installato né l'attivazione delle fasce.</p>
      <p className="note">Questa pagina non si collega all'inverter o a Tesla. Il file viene analizzato nel browser e non viene caricato sul server.</p>
    </section>
    <section className="data-card">
      <h2>Versioni riportate nell’app</h2>
      <p className="note">Riferimento AF6K-SLP comunicato dall’utente il 10 dicembre 2026; non estratto dal file caricato.</p>
      <dl>
        <div><dt>Hardware</dt><dd>1.02</dd></div>
        <div><dt>DSP principale</dt><dd>12.05</dd></div>
        <div><dt>DSP secondario</dt><dd>1.01</dd></div>
        <div><dt>HMI</dt><dd>1.63</dd></div>
        <div><dt>Protocollo</dt><dd>1.01</dd></div>
      </dl>
      <p className="note">La revisione 1.4 del documento non dimostra l’equivalenza con il protocollo 1.01 dell’app.
        Il documento descrive quattro fasce per gruppo: supporto e attivazione sul modello SLP restano da confermare.</p>
    </section>
    <section className="data-card">
      <h2>Apri un backup EMS</h2>
      <label htmlFor="ems-backup">File JSON con timestamp e registri holding (massimo 256 KiB)</label>
      <p><input id="ems-backup" type="file" accept=".json,application/json" onChange={load} disabled={busy} /></p>
      <p role="status">{busy ? "Analisi in corso…" : !backup && !error ? "Nessun backup caricato. Nessun valore live disponibile." : ""}</p>
      {error && <p role="alert" className="status-error">{error}</p>}
    </section>
    {report && <>
      <section className="metric-grid" aria-label="Riepilogo backup">
        <article className="metric-card"><h3>Acquisizione · Europe/Rome</h3><p className="metric-value">{new Intl.DateTimeFormat("it-IT", { dateStyle: "short", timeStyle: "medium", timeZone: "Europe/Rome" }).format(new Date(backup.timestamp))}</p><p className="note">Snapshot storico, non dati in tempo reale.</p></article>
        <article className="metric-card"><h3>Registri presenti</h3><p className="metric-value">{report.count}</p><p className="note">Backup parziale, non ripristino completo.</p></article>
        <article className="metric-card"><h3>Modalità · registro 2500</h3><p>{report.mode}</p></article>
        <article className="metric-card"><h3>Prima fascia AC · 2509–2510</h3><p className="metric-value">{report.firstAcSlot}</p><p className="note">Decodifica HH/MM ipotizzata. Abilitazione non confermata; 00:00 non equivale a disabilitato.</p></article>
      </section>
      <section className="table-card">
        <h2>Parametri di carica e SOC</h2>
        <p>Percentuali secondo la scala del documento v1.4. Il SOC minimo di scarica forzata non identifica necessariamente la riserva generale della batteria.</p>
        <div className="table-wrapper"><table><caption>Valori storici, nessuna modifica applicabile</caption>
          <thead><tr><th scope="col">Parametro</th><th scope="col">Registro</th><th scope="col">Grezzo</th><th scope="col">Percentuale</th><th scope="col">Verifica</th></tr></thead>
          <tbody>{report.parameters.map(p => <tr key={p.address}><th scope="row">{p.label}</th><td>{p.address}</td><td>{p.raw ?? "Assente"}</td><td>{p.percent === null ? "Non interpretata" : new Intl.NumberFormat("it-IT", {maximumFractionDigits: 1}).format(p.percent) + "%"}</td><td>{p.status}</td></tr>)}</tbody>
        </table></div>
      </section>
      <section className="page-grid" aria-label="Programmazioni EMS">
        <div className="section-header"><h2>Fasce orarie del backup</h2><p>Quattro fasce per gruppo nel documento. Presenza di un orario e attivazione effettiva sono verifiche distinte.</p></div>
        {report.schedules.map(group => <article className="table-card" key={group.label}>
          <h3>{group.label}</h3>
          <div className="table-wrapper"><table><caption>{group.label} · decodifica HH/MM ipotizzata</caption>
            <thead><tr><th scope="col">Fascia</th><th scope="col">Registri</th><th scope="col">Inizio</th><th scope="col">Fine</th><th scope="col">Interpretazione</th></tr></thead>
            <tbody>{group.slots.map(slot => <tr key={slot.address}><th scope="row">{slot.number}</th><td>{slot.address}–{slot.address + 1}</td><td>{slot.start ?? "Assente/non valido"}</td><td>{slot.end ?? "Assente/non valido"}</td><td>{slot.status}</td></tr>)}</tbody>
          </table></div>
        </article>)}
      </section>
      <section className="table-card">
        <h2>Copertura dei gruppi da verificare</h2>
        <div className="table-wrapper"><table><caption>Registri descritti nel documento v1.4; compatibilità firmware da confermare</caption>
          <thead><tr><th scope="col">Gruppo</th><th scope="col">Registri</th><th scope="col">Presenti</th><th scope="col">Mancanti</th></tr></thead>
          <tbody>{report.groups.map(g => <tr key={g.start}><td>{g.label}</td><td>{g.start}–{g.end}</td><td>{g.available}</td><td>{g.missing.join(", ") || "Nessuno; semantica da verificare"}</td></tr>)}</tbody>
        </table></div>
      </section>
      <section className="table-card">
        <h2>Valori grezzi del backup</h2>
        <p>Il valore 170 del registro 2501 e il valore 27 del registro 207 non vengono trattati come prova di abilitazione.</p>
        <div className="table-wrapper"><table><caption>Holding registers acquisiti nel file selezionato</caption>
          <thead><tr><th scope="col">Registro</th><th scope="col">Decimale</th><th scope="col">Esadecimale</th></tr></thead>
          <tbody>{report.rows.map(([a,v]) => <tr key={a}><td>{a}</td><td>{v}</td><td>{"0x" + v.toString(16).toUpperCase().padStart(4,"0")}</td></tr>)}</tbody>
        </table></div>
      </section>
    </>}
  </div>;
}
