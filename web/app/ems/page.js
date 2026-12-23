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
  failed: "Esito da verificare", conflict: "Controlla lettura, fasce e limiti", expired: "Scaduta" };

const modes = ["Autoconsumo", "Priorità carica", "Priorità vendita"];
const bits = [4,5,6,16];
function encode(t) {
  const [h,m] = t.split(":").map(Number);
  return h*256+m;
}
function Edit({label, initial, time, disabled, save, min=0}) {
  const [draft,setDraft] = useState(initial);
  const fields = time ? ["Inizio","Fine"] : ["Valore %"];
  return <form className={styles.edit} onSubmit={e=>{
    e.preventDefault();
    save(time ? draft.map(encode) : Math.round(Number(draft[0])*10), draft.join(" – "));
  }}>
    <strong>{label}</strong>
    <div>{fields.map((name,i)=><label key={name}>{name}
      <input required type={time?"time":"number"} {...(time?{}:{min,max:100,step:0.1})}
        value={draft[i]} onChange={e=>setDraft(draft.map((v,j)=>i===j?e.target.value:v))}/>
    </label>)}</div>
    <button disabled={disabled || draft.join()===initial.join()}>Salva</button>
    {time && <button type="button" disabled={disabled} onClick={()=>setDraft(["00:00","00:00"])}>Azzera</button>}
  </form>;
}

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
  const stamp = Date.parse(snapshot.timestamp);
  const stale = Math.abs(Date.now() - stamp) > 180000;
  const used = requests.some(row => Date.parse(row.snapshot) === stamp);
  const flags = h[206]*65536+h[207];
  const disabled = busy || stale || used || !modes[h[2500]] || (flags & ~65648)!==11 || h[2548] == null;
  async function change(kind,index,value,description) {
    if (disabled || !window.confirm(description+"\nConfermi la modifica sull’inverter? Può cambiare acquisti, vendite e uso della batteria.")) return;
    setBusy(true);
    setError("");
    try {
      await submitEmsChange(snapshot.timestamp, {kind,index,value,description});
      setError("Richiesta inviata. Controlla l’esito nelle ultime richieste.");
      setRefresh(value => value + 1);
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }
  return <>
    <section className={styles.overview}>
      <small>Modalità inverter</small>
      <h2>{modes[h[2500]] ?? "Modalità " + h[2500]}</h2>
      <span>{stale ? "Lettura scaduta" : "Ultima lettura"} · {date.format(stamp)}</span>
    </section>
    <section>
      {(flags & ~65648)!==11&&<p role="status">Comandi sospesi per configurazione non riconosciuta. {flags & (1<<18)?"Bit 18 attivo, funzione da verificare.":""} Consulta le modifiche in Diagnostica.</p>}
      <h2>Modalità principale</h2>
      <select className={styles.mode} disabled={disabled} value={h[2500]} onChange={e=>{
        const i=Number(e.target.value);
        change("mode",0,i,modes[h[2500]]+" → "+modes[i]);
      }}>
        {!modes[h[2500]] && <option value={h[2500]}>Modalità speciale · sola lettura</option>}
        {modes.map((m,i)=><option key={m} value={i}>{m}</option>)}
      </select>
      <p>Comandi da protocollo v1.4. Verifica l’esito dopo ogni invio. Le modalità tecniche richiedono una verifica specifica per SLP.</p>
      <p role="status">{busy ? "Invio…" : used ? "Attendi la nuova lettura dopo il comando." : disabled ? "Configurazione incompleta, scaduta o incompatibile." : error}</p>
    </section>
    <h2>Programmazione</h2>
    <p>Orari dell’inverter. Usa 00:00 – 00:00 per azzerare una fascia. Evita sovrapposizioni e intervalli a cavallo della mezzanotte.</p>
    {report.schedules.map(({label,slots},g)=>{
      const active=Boolean(flags & (1<<bits[g]));
      return <details key={label} open={g===0}>
        <summary>{label} · {active?"Attiva":"Disattiva"}</summary>
        <button className={styles.toggle} disabled={disabled} onClick={()=>change("toggle",g,!active,
          label+" → "+(active?"disattiva":"attiva")+" · "+slots.map(s=>s.start+"–"+s.end).join(", "))}>
          {active?"Disattiva":"Attiva"} programmazione</button>
        {slots.map(({number,start,end},i)=>start && end ? <Edit key={i+start+end} time label={"Fascia "+number}
          disabled={disabled} initial={[start,end]} save={(v,t)=>change("slot",g*4+i,v,label+" · "+number+" · "+start+" – "+end+" → "+t)}/> :
          <p key={i}>Fascia {number} non leggibile</p>)}
      </details>;
    })}
    <details><summary>Potenza e limiti di carica</summary>
      {report.parameters.map(({address,label,percent})=>percent==null ? <p key={address}>{label} · sola lettura</p> :
        <Edit key={address+"-"+percent} initial={[String(percent)]} min={address===2506?15:0}
          label={label} disabled={disabled} save={(v,t)=>change("limit",address,v,label+" · "+percent+"% → "+t+"%")}/>)}
      <p>Per prudenza il minimo di scarica forzata resta almeno al 15%.</p>
    </details>
    <details open><summary>Ultime richieste</summary>
      {!requests.length && <p>Nessuna modifica dall’app.</p>}
      {requests.map(row => <p key={row.created_at}>{date.format(new Date(row.created_at))} · {row.setting?.description ?? (row.enabled ? "AC ON" : "AC OFF")} · {outcomes[row.status]}</p>)}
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
