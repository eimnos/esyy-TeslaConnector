"use client";

import { useState } from "react";
import EnergyNav from "../energy/energy-nav";
import { MAX_BACKUP_BYTES, parseBackup, inspectBackup } from "../../lib/ems-backup.mjs";

export default function EmsPage() {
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
    <EnergyNav current="ems" />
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
