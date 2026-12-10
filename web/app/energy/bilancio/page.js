"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { readLedgerSeed, readTeslaChargeHistory, readTeslaOdometer, useEnergyCloud } from "../use-energy-cloud";
import EnergyNav from "../energy-nav";
import styles from "./bilancio.module.css";

const sections = ["Riepilogo", "Fotovoltaico", "Bollette", "GSE", "Ricariche", "Parametri"];
const euro = new Intl.NumberFormat("it-IT", {style:"currency", currency:"EUR"});
const number = new Intl.NumberFormat("it-IT", {maximumFractionDigits:2});
const monthKey = (y,m) => `${y}-${String(m).padStart(2,"0")}`;
const entries = {
  Fotovoltaico: [["use","Consumo (kWh)"],["buy","Prelievo (kWh)"],["sold","Immissione (kWh)"]],
  Bollette: [["billKwh","Energia fatturata (kWh)"],["bill","Totale bolletta (€)"]],
  GSE: [["gseKwh","Energia riconosciuta (kWh)"],["gse","Ricavo effettivo (€)"]]
};
const defaults = {cost:null,deduction:50,buy:null,sell:null};
const present = value => typeof value === "number" && Number.isFinite(value);
const ledgerDate = new Intl.DateTimeFormat("it-IT", { dateStyle: "short", timeZone: "Europe/Rome" });
const ledgerMonth = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", timeZone: "Europe/Rome" });
const money = x => present(x) ? euro.format(x) : "—";

function importedMonth(row) {
  return {...Object.fromEntries(Object.entries({use:2,buy:3,sold:4,billKwh:11,bill:12,gseKwh:14,gse:15,ev:18,suc:19,evCost:20,sucCost:21,km:22}).map(([key,index])=>[key,present(row[index])?row[index]:null])),source:row};
}

function balance(item, params) {
  if (![item?.use,params?.buy].every(present)) return null;
  const baseline = item.use * params.buy;
  const estimatedBill = present(item.buy) ? item.buy * params.buy : null;
  const estimatedGse = present(item.sold) && present(params.sell) ? item.sold * params.sell : null;
  const bill = item.bill ?? estimatedBill;
  const gse = item.gse ?? estimatedGse;
  return {baseline, bill, gse, savings: present(bill) && present(gse) ? baseline-bill+gse : null,
    estimated: !present(item.bill) || !present(item.gse)};
}

function effectiveParams(current, date) {
  const versions = Object.keys(current.rates).filter(key=>key<=date).sort();
  return {...current.params, ...(current.rates[versions.at(-1)] ?? {})};
}

function price(session, data) {
  if (present(session.cost)) return session.cost;
  const rule = data.places[session.place.trim().toLocaleLowerCase("it")];
  if (rule === "free") return 0;
  if (rule === "home") {
    const key=session.date.slice(0,7);
    const item=data.months[key];
    const rate=present(item?.bill)&&item.billKwh>0 ? item.bill/item.billKwh : effectiveParams(data,key).buy;
    return present(rate) ? session.kwh*rate : null;
  }
  return null;
}

function readNumber(form, name) {
  const value = new FormData(form).get(name);
  return value == null || value === "" ? null : Number(value);
}

export default function BalancePage() {
  const cloud=useEnergyCloud();
  if (cloud.configured && (!cloud.session || !["ready","empty"].includes(cloud.reading?.state))) {
    return <main className={styles.page} data-energy-shell><h1>Bilancio</h1><p>Accedi a ESYY Energy per aprire il bilancio.</p><Link href="/energy">Vai a ESYY Energy</Link></main>;
  }
  return <Ledger key={cloud.session?.user?.id ?? "local"} cloudEnabled={cloud.configured} storageKey={`esyy-balance-v1:${cloud.session?.user?.id ?? "local"}`}/>;
}

function Ledger({storageKey,cloudEnabled}) {
  const [data,setData] = useState(null);
  const [month,setMonth] = useState(() => new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit"}).format(new Date()));
  const [tab,setTab] = useState(0);
  const [notice,setNotice] = useState("");
  const [odometer, setOdometer] = useState([]);
  const [teslaSessions,setTeslaSessions] = useState([]);
  const touch=useRef(null);
  useEffect(()=>{
    try { setData(JSON.parse(localStorage.getItem(storageKey)) ?? {months:{},params:defaults,rates:{},sessions:[],places:{casa:"home",lidl:"free"},headings:[]}); }
    catch { setNotice("Dati locali illeggibili."); }
  },[storageKey]);
  useEffect(()=>{
    if (!cloudEnabled) return;
    let active=true;
    readLedgerSeed().then(raw=>{
      if (!active || raw?.version!==1 || !Array.isArray(raw.rows) || !Array.isArray(raw.headings)) return;
      const imported=Object.fromEntries(raw.rows.map(row=>[monthKey(row[0],row[1]),importedMonth(row)]));
      setData(current=>current && ({...current,headings:current.headings.length?current.headings:raw.headings,
        months:{...imported,...current.months},params:{...defaults,...raw.parameters,...Object.fromEntries(Object.entries(current.params).filter(([,v])=>v!==null))}}));
    }).catch(()=>{if(active)setNotice("Storico online momentaneamente indisponibile.");});
    readTeslaChargeHistory().then(rows => {
      if (active) setTeslaSessions(rows.filter(row => typeof row?.id === "string" &&
        typeof row.date === "string" && typeof row.place === "string" && present(row.kwh)));
    }).catch(() => { if (active) setTeslaSessions(null); });
    readTeslaOdometer().then(rows => {
      if (active) setOdometer(rows.filter(row => present(row?.odometer_km) &&
        Number.isFinite(Date.parse(row.sample_timestamp))));
    }).catch(() => { if (active) setOdometer(null); });
    return ()=>{active=false;};
  },[cloudEnabled,storageKey]);
  function save(next,message="Salvato su questo dispositivo.") {
    try { localStorage.setItem(storageKey,JSON.stringify(next)); setData(next); setNotice(message); }
    catch { setNotice("Salvataggio locale non riuscito."); }
  }
  if (!data) return <main className={styles.page}><p role="status">{notice || "Caricamento bilancio…"}</p></main>;
  const monthData=data.months[month] ?? {};
  const distanceSamples = odometer?.filter(row => ledgerMonth.format(new Date(row.sample_timestamp)) === month) ?? [];
  const newestDistance = distanceSamples[0];
  const oldestDistance = distanceSamples.at(-1);
  const knownDistance = oldestDistance && newestDistance !== oldestDistance &&
    newestDistance.odometer_km >= oldestDistance.odometer_km;
  const effective=effectiveParams(data,month);
  const thisBalance=balance(monthData,effective);
  const months=Object.keys(data.months).filter(key=>key<=month);
  const aggregate=months.map(key=>balance(data.months[key],effectiveParams(data,key))).filter(value=>present(value?.savings));
  const recovered=aggregate.length ? aggregate.reduce((a,b)=>a+b.savings,0) : null;
  const net=present(effective.cost) ? effective.cost*(1-effective.deduction/100):null;
  const series=Object.keys(data.months).sort().slice(-12).map(date=>({date,value:balance(data.months[date],effectiveParams(data,date))?.savings}));
  const scale=Math.max(1,...series.map(item=>Math.abs(item.value ?? 0)));
  const missing=[!present(monthData.bill)&&"Importo bolletta",!present(monthData.gse)&&"Ricavo GSE"].filter(Boolean);
  const charges = new Map((teslaSessions ?? []).map(session => [session.id, session]));
  for (const session of data.sessions) charges.set(session.id, session);
  const allCharges = [...charges.values()].filter(session => session.date.slice(0,7) === month);
  const toReview=allCharges.filter(session=>price(session,data)===null);
  const reviewed=allCharges.filter(session=>price(session,data)!==null);
  const chargingTotal=reviewed.length ? reviewed.reduce((sum,s)=>sum+price(s,data),0):null;
  async function importHistory(event) {
    const file=event.target.files?.[0]; event.target.value="";
    if(!file) return;
    try {
      if(file.size>2_000_000) throw Error();
      const raw=JSON.parse(await file.text());
      if(raw.version!==1 || !Array.isArray(raw.rows) || !Array.isArray(raw.headings) ||
        !raw.rows.every(row=>Array.isArray(row)&&Number.isInteger(row[0])&&Number.isInteger(row[1])&&row[1]>=1&&row[1]<=12)) throw Error();
      const imported=Object.fromEntries(raw.rows.map(row=>[monthKey(row[0],row[1]),importedMonth(row)]));
      save({...data,months:{...imported,...data.months},params:{...defaults,...raw.parameters,...Object.fromEntries(Object.entries(data.params).filter(([,v])=>v!==null))},headings:raw.headings},`${raw.rows.length} mesi importati. I mesi già presenti conservano le modifiche.`);
      const latest=Object.keys(imported).sort().at(-1);
      if(latest) setMonth(latest);
    } catch { setNotice("File storico non valido."); }
  }
  async function importCharges(event) {
    const file=event.target.files?.[0]; event.target.value="";
    if(!file) return;
    try {
      if(file.size>2_000_000) throw Error();
      const rows=JSON.parse(await file.text());
      if(!Array.isArray(rows) || !rows.every(s=>s && typeof s.id==="string" && s.id.trim() &&
        typeof s.date==="string" && /^\d{4}-\d{2}-\d{2}$/.test(s.date) && Number.isFinite(Date.parse(s.date)) &&
        typeof s.place==="string" && s.place.trim() && present(s.kwh) && s.kwh>=0 &&
        (s.cost==null || present(s.cost)&&s.cost>=0))) throw Error();
      const map=new Map(data.sessions.map(s=>[s.id,s]));
      let added=0;
      for(const row of rows) {
        if(map.has(row.id)) continue;
        map.set(row.id,{id:row.id,date:row.date,place:row.place.trim(),kwh:row.kwh,cost:row.cost??null});
        added++;
      }
      save({...data,sessions:[...map.values()]},`${added} sessioni importate. Le sessioni già presenti conservano le modifiche.`);
      if(rows.length)setMonth(rows.map(s=>s.date).sort().at(-1).slice(0,7));
    } catch { setNotice("File sessioni non valido. Campi richiesti: id, date, place e kwh."); }
  }
  function exportBalance() {
    const blob=new Blob([JSON.stringify(data,null,2)],{type:"application/json"});
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a"); a.href=url; a.download="esyy-bilancio-backup.json"; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  return <main className={styles.page} data-energy-shell lang="it">
    <header className={styles.header}><div><span className={styles.brand}>ESYY ENERGY</span><h1>Bilancio mensile</h1></div>
      <label>Mese <input type="month" value={month} onChange={event=>event.target.value&&setMonth(event.target.value)} /></label></header>
    <nav className={styles.menu} aria-label="Sezioni bilancio">{sections.map((name,i)=><button key={name} type="button" aria-current={tab===i?"page":undefined} onClick={()=>setTab(i)}>{name}</button>)}</nav>
    <p className={styles.status} role="status">{notice}</p>
    <section className={styles.panel} onTouchStart={e=>{touch.current=e.target.closest("input,button,select,textarea,summary")?null:[e.touches[0].clientX,e.touches[0].clientY];}} onTouchEnd={e=>{
      if(!touch.current)return;
      const dx=e.changedTouches[0].clientX-touch.current[0],dy=e.changedTouches[0].clientY-touch.current[1];
      if(Math.abs(dx)>65&&Math.abs(dx)>2*Math.abs(dy))setTab(i=>Math.max(0,Math.min(sections.length-1,i+(dx<0?1:-1))));
      touch.current=null;
    }}>
      {tab===0 && <>
        <div className={styles.hero}><div><span>Risparmio del mese</span><strong>{money(thisBalance?.savings)}</strong><small>{present(thisBalance?.savings) ? (thisBalance.estimated ? "Stima con i dati disponibili" : "Con bolletta e ricavo GSE inseriti") : "Misure o tariffe mancanti"}</small></div>
          <div className={styles.recovery}><span>Ammortamento</span><strong>{present(recovered)&&net>0?number.format(100*recovered/net)+"%":"—"}</strong><progress aria-label="Quota di ammortamento" value={present(recovered)&&net>0?Math.max(0,Math.min(1,recovered/net)):0} max="1"/><small>{money(recovered)} recuperati su {money(net)}</small></div></div>
        <div className={styles.kpis}>{[
          ["Consumo",present(monthData.use)?number.format(monthData.use)+" kWh":"—",""],
          ["Prelievo",present(monthData.buy)?number.format(monthData.buy)+" kWh":"—",""],
          ["Immissione",present(monthData.sold)?number.format(monthData.sold)+" kWh":"—",""],
          ["Ricariche con costo",money(chargingTotal),toReview.length?`${toReview.length} da completare`:""]
        ].map(([label,value,detail])=><article key={label} className={styles.card}><span>{label}</span><strong>{value}</strong>{detail&&<small>{detail}</small>}</article>)}</div>
        {series.some(item=>present(item.value))&&<section className={styles.card}><h2>Risparmio mensile</h2><div className={styles.graph}>
          {series.map(item=><button type="button" className={styles.graphMonth} key={item.date} onClick={()=>setMonth(item.date)} aria-label={`${item.date}: ${money(item.value)}`} aria-pressed={month===item.date}>
            <span className={styles.track}><span style={{height:`${present(item.value)?Math.max(4,Math.abs(item.value)/scale*100):0}%`}} data-negative={item.value<0}/></span><span>{item.date.slice(5)}/{item.date.slice(2,4)}</span></button>)}</div></section>}
        {missing.length>0&&<div className={styles.missing}><strong>Da completare</strong>{missing.map(label=><button key={label} onClick={()=>setTab(label==="Ricavo GSE"?3:2)}>{label} →</button>)}</div>}
        {monthData.source && <details className={styles.card}><summary>Riga originale del foglio</summary><dl>{data.headings.slice(2).map((label,i)=>label&&monthData.source[i+2]!==""&&monthData.source[i+2]!=null&&<div key={i}><dt>{label}</dt><dd>{typeof monthData.source[i+2]==="number"?number.format(monthData.source[i+2]):monthData.source[i+2]}</dd></div>)}</dl></details>}
        <p className={styles.storage}>Questa versione salva il bilancio nel browser. <button onClick={exportBalance}>Esporta una copia</button></p>
      </>}
      {entries[sections[tab]] && <form className={styles.card} key={sections[tab]+month} onSubmit={e=>{e.preventDefault(); const next={...monthData}; for(const [key] of entries[sections[tab]])next[key]=readNumber(e.currentTarget,key);save({...data,months:{...data.months,[month]:next}});}}>
        <h2>{sections[tab]}</h2><div className={styles.inputs}>{entries[sections[tab]].map(([key,label])=><label key={key}>{label}<input name={key} type="number" step="any" min="0" defaultValue={monthData[key]??""} /></label>)}</div><button>Salva mese</button>
      </form>}
      {tab===4 && <>
        <section className={styles.card}>
          <h2>Chilometri Tesla</h2>
          {present(monthData.km) && <p>Km del foglio: <strong>{number.format(monthData.km)} km</strong></p>}
          {newestDistance && <p>Contachilometri del {ledgerDate.format(new Date(newestDistance.sample_timestamp))}: <strong>{number.format(newestDistance.odometer_km)} km</strong></p>}
          {knownDistance && <p>Tra il {ledgerDate.format(new Date(oldestDistance.sample_timestamp))} e il {ledgerDate.format(new Date(newestDistance.sample_timestamp))}: <strong>{number.format(newestDistance.odometer_km - oldestDistance.odometer_km)} km</strong></p>}
          {odometer === null ? <p>Letture Tesla momentaneamente indisponibili.</p>
            : !newestDistance && <p>Nessuna lettura del contachilometri per il mese selezionato.</p>}
        </section>
        <div className={styles.card}><h2>Ricariche</h2><p>{present(monthData.ev)?`Storico del foglio: ${number.format(monthData.ev)} kWh di ricarica${present(monthData.suc)?`, ${number.format(monthData.suc)} kWh Supercharger`:""}.`:""} Le singole sessioni sono mostrate a parte.</p>
          <label>Importa sessioni JSON<input type="file" accept=".json,application/json" onChange={importCharges}/></label>
          <p>Formato: array con id, date (AAAA-MM-GG), place, kwh e costo opzionale in cost.</p>
          {teslaSessions === null && <p>Storico Tesla momentaneamente indisponibile.</p>}
          {allCharges.length===0&&<p>Nessuna sessione per questo mese.</p>}
          {[...toReview,...reviewed].map(s=><form key={s.id} className={styles.session} onSubmit={e=>{e.preventDefault();const cost=readNumber(e.currentTarget,"cost"); save({...data,sessions:[...data.sessions.filter(item=>item.id!==s.id),{...s,cost}]});}}>
            <span>{s.date} · {s.place} · {number.format(s.kwh)} kWh · {price(s,data)===null?"Costo da inserire":money(price(s,data))}</span>
            <label>Costo effettivo (€)<input name="cost" type="number" step=".01" min="0" defaultValue={s.cost??""}/></label><button>Salva costo</button>
          </form>)}
        </div>
        <form className={styles.card} key={month} onSubmit={e=>{e.preventDefault();const form=e.currentTarget, values=new FormData(form);const date=values.get("date"), place=values.get("place").trim();if(!place)return;
          save({...data,sessions:[...data.sessions,{id:crypto.randomUUID(),date,place,kwh:readNumber(form,"kwh"),cost:readNumber(form,"cost")}]});setMonth(date.slice(0,7));form.reset();}}>
          <h2>Aggiungi sessione</h2><div className={styles.inputs}><label>Data<input name="date" type="date" required/></label><label>Luogo<input name="place" required placeholder="Casa, Lidl, stazione…"/></label>
          <label>Energia (kWh)<input name="kwh" type="number" step=".01" min="0" required/></label><label>Costo effettivo (€)<input name="cost" type="number" step=".01" min="0"/></label></div><button>Aggiungi</button>
        </form>
        <form className={styles.card} onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget),place=f.get("place").trim().toLocaleLowerCase("it");if(place)save({...data,places:{...data.places,[place]:f.get("rule")}});}}>
          <h2>Regole per luogo</h2><div className={styles.inputs}><label>Luogo<input name="place" required/></label><label>Costo<select name="rule"><option value="free">Gratuito</option><option value="home">Tariffa di casa</option><option value="manual">Da indicare per ogni ricarica</option></select></label></div>
          <button>Salva regola</button><ul>{Object.entries(data.places).map(([name,value])=><li key={name}>{name} · {{free:"Gratuito",home:"Tariffa di casa",manual:"Costo manuale"}[value]}</li>)}</ul>
        </form>
      </>}
      {tab===5 && <>
        <form className={styles.card} key={month} onSubmit={e=>{e.preventDefault(); const f=e.currentTarget;save({...data,params:{...data.params,cost:readNumber(f,"cost"),deduction:readNumber(f,"deduction")??50},rates:{...data.rates,[month]:{buy:readNumber(f,"buy"),sell:readNumber(f,"sell"),diesel:readNumber(f,"diesel")}}});}}>
          <h2>Impianto e tariffe</h2><p>Le tariffe entrano in vigore dal mese selezionato.</p><div className={styles.inputs}>
          {[[ "cost","Costo impianto (€)"],["deduction","Detrazione (%)"],["buy","Acquisto (€/kWh)"],["sell","Immissione stimata (€/kWh)"],["diesel","Diesel (€/l)"]].map(([key,label])=><label key={key}>{label}<input name={key} type="number" min="0" max={key==="deduction"?100:undefined} step="any" defaultValue={effective[key]??""}/></label>)}</div><button>Salva parametri</button>
        </form>
        <div className={styles.card}><h2>Importa lo storico del foglio</h2><label>File storico JSON<input type="file" accept=".json,application/json" onChange={importHistory}/></label></div>
      </>}
    </section>
    <EnergyNav current="balance" />
  </main>;
}

