"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { readMeterMonth, readEnergyDay, readEnergyTotals, readLedgerSeed, readTeslaAppSummaries, readTeslaChargeHistory, readTeslaOdometer, useEnergyCloud } from "../use-energy-cloud";
import Analysis from "./Analysis";
import EnergyNav from "../energy-nav";
import styles from "./bilancio.module.css";
import { homeTariff, calculateMonth, dieselReference, extendSheetMonth, monthlyComparisons, present, recovery, sheetCutoff, solarmanCutoff, sum, teslaSessionCost, totals } from "./metrics.mjs";

const sections = ["Riepilogo", "Analisi", "Fotovoltaico", "Bollette", "GSE", "Tesla", "Jaecoo", "Clima", "Parametri"];
const euro = new Intl.NumberFormat("it-IT", {style:"currency", currency:"EUR"});
const number = new Intl.NumberFormat("it-IT", {maximumFractionDigits:2});
const monthKey = (y,m) => `${y}-${String(m).padStart(2,"0")}`;
const meterEntries = [["use","Consumo (kWh)"],["buy","Prelievo (kWh)"],["sold","Immissione (kWh)"]];
const documents = {
  Bollette: { add: "Aggiungi bolletta", energy: "billKwh", amount: "bill", energyLabel: "Energia fatturata", amountLabel: "Totale bolletta" },
  GSE: { add: "Aggiungi conto GSE", energy: "gseKwh", amount: "gse", energyLabel: "Energia riconosciuta", amountLabel: "Ricavo effettivo" },
};
const monthTitle = new Intl.DateTimeFormat("it-IT", { month: "long", year: "numeric", timeZone: "UTC" });
const monthLabel = key => monthTitle.format(new Date(key + "-01T00:00:00Z"));
const percent = new Intl.NumberFormat("it-IT", { style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero" });
const defaults = {cost:null,deduction:50,buy:null,sell:null};
const ledgerDate = new Intl.DateTimeFormat("it-IT", { dateStyle: "short", timeZone: "Europe/Rome" });
const ledgerMonth = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", timeZone: "Europe/Rome" });
const money = x => present(x) ? euro.format(x) : "—";

function importedMonth(row) {
  return {...Object.fromEntries(Object.entries({use:2,buy:3,sold:4,billKwh:11,bill:12,gseKwh:14,gse:15,ev:18,suc:19,evCost:20,sucCost:21,km:22,estimatedKm:23,historicalDiesel:24}).map(([key,index])=>[key,present(row[index])?row[index]:null])),source:row};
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
  const params = {...current.params, ...(current.rates[versions.at(-1)] ?? {})};
  return {...params,dieselConsumption:params.dieselConsumption??6};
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
  const [scope,setScope] = useState("month");
  const [sessionFilter, setSessionFilter] = useState("missing");
  const [notice,setNotice] = useState("");
  const [odometer, setOdometer] = useState([]);
  const [teslaSessions,setTeslaSessions] = useState([]);
  const [teslaAppSummaries, setTeslaAppSummaries] = useState([]);
  const [fuel, setFuel] = useState(null);
  const [jaecoo, setJaecoo] = useState(null);
  const [afore, setAfore] = useState(null);
  const cutoffMonth = sheetCutoff.slice(0, 7);
  const cutoffDay = sheetCutoff.slice(0, 10);
  const solarmanDay = solarmanCutoff.slice(0, 10);
  const selectedYear = month.slice(0, 4);
  const jaecooYears = [...new Set([selectedYear, ...Object.keys(data?.months ?? {}).map(key=>key.slice(0,4))])].sort().join(",");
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
    readTeslaAppSummaries().then(rows => {
      if (active) setTeslaAppSummaries(rows);
    }).catch(() => { if (active) setTeslaAppSummaries(null); });
    return ()=>{active=false;};
  },[cloudEnabled,storageKey]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/diesel-reference", { signal:controller.signal }).then(response => response.ok ? response.json() : null)
      .then(value => {
        if (!controller.signal.aborted && present(value?.price)) setFuel(value);
      }).catch(() => {});
    return () => controller.abort();
  }, []);
  const [retry,setRetry]=useState(0);
  useEffect(() => {
    if (!cloudEnabled) return;
    const controller = new AbortController();
    const {signal}=controller;
    const years=jaecooYears.split(",").filter(y=>y>="2026" && y<=ledgerMonth.format(new Date()).slice(0,4));
    const rows=[], failed=[];
    async function readYear(year){
      try {
        rows.push(...await readEnergyTotals(signal,year,"year"));
        return;
      } catch { if(signal.aborted)return; }
      for(let i=1;i<=12&&!signal.aborted;i++){
        const key=monthKey(year,i);
        if(key<"2026-12" || key>ledgerMonth.format(new Date())) continue;
        try {
          const days=await readEnergyTotals(signal,key,"month");
          const measurements={};
          for(const field of ["jaecoo","heatPump","airConditioner","solar","grid","export","home","climate"]){
            measurements[field]=sum(days.map(row=>row.measurements?.[field]));
          }
          rows.push({bucket:key+"-01",measurements});
        } catch {
          if(signal.aborted)return;
          try {rows.push(await readMeterMonth(signal,key));}
          catch {failed.push(key);}
        }
      }
    }
    Promise.allSettled(years.map(readYear)).then(()=>{
      if(!signal.aborted)setJaecoo({key:jaecooYears,rows,failed});
    });
    return ()=>controller.abort();
  }, [cloudEnabled,jaecooYears,retry]);
  useEffect(() => {
    if (!cloudEnabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    Promise.allSettled([readEnergyDay(signal, cutoffDay), readEnergyDay(signal, solarmanDay),
      readEnergyTotals(signal, cutoffMonth, "month")]).then(([first, last, days]) => {
      if (!signal.aborted) setAfore({
        samples: [...(first.value ?? []), ...(last.value ?? [])],
        days: days.value,
        error: [first, last, days].some(result => result.status === "rejected"),
      });
    });
    return () => controller.abort();
  }, [cloudEnabled, cutoffDay, solarmanDay, cutoffMonth]);
  function save(next,message="Salvato su questo dispositivo.") {
    try { localStorage.setItem(storageKey,JSON.stringify(next)); setData(next); setNotice(message); return true; }
    catch { setNotice("Salvataggio locale non riuscito."); return false; }
  }
  if (!data) return <main className={styles.page}><p role="status">{notice || "Caricamento bilancio…"}</p></main>;
  const monthData=data.months[month] ?? {};
  const distanceSamples = odometer?.filter(row => ledgerMonth.format(new Date(row.sample_timestamp)) === month) ?? [];
  const newestDistance = distanceSamples[0];
  const oldestDistance = distanceSamples.at(-1);
  const knownDistance = oldestDistance && newestDistance !== oldestDistance &&
    newestDistance.odometer_km >= oldestDistance.odometer_km;
  const effective=effectiveParams(data,month);
  const reportMonth = key => {
    const item = data.months[key] ?? {};
    return key === cutoffMonth ? extendSheetMonth(item, afore?.samples, afore?.days) : item;
  };
  const series=Object.keys(data.months).sort().slice(-12).map(date=>({date,value:balance(reportMonth(date),effectiveParams(data,date))?.savings}));
  const scale=Math.max(1,...series.map(item=>Math.abs(item.value ?? 0)));
  const missing=[!present(monthData.bill)&&"Importo bolletta",!present(monthData.gse)&&"Ricavo GSE"].filter(Boolean);
  const charges = new Map((teslaSessions ?? []).map(session => [session.id, session]));
  for (const session of data.sessions) charges.set(session.id, session);
  const byMonth = new Map();
  for (const session of charges.values()) {
    const key = session.date.slice(0, 7);
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(session);
  }
  const allCharges = byMonth.get(month) ?? [];
  const latestMonth = ledgerMonth.format(new Date());
  const monthlyCosts = new Map(Object.keys(data.months).map(key =>
    [key, calculateMonth(reportMonth(key), effectiveParams(data, key), [], () => null)]));
  const tariff = key => homeTariff(key, date => monthlyCosts.get(date));
  const tariffLabel = key => {
    const {rate,source}=tariff(key);
    return source + (present(rate) ? " · "+rate.toLocaleString("it-IT",{maximumFractionDigits:4})+" €/kWh consumato" : " · tariffa non disponibile");
  };
  const placeKey = place => place.trim().toLocaleLowerCase("it");
  const sessionPrice = session =>
    teslaSessionCost(session, session.home===true ? "home" : data.places[placeKey(session.place)], tariff(session.date.slice(0, 7)).rate);
  const production = new Map((jaecoo?.key === jaecooYears ? jaecoo.rows ?? [] : [])
    .map(row => [row.bucket.slice(0, 7), row]));
  const history = [...new Set([...Object.keys(data.months), ...byMonth.keys(), ...production.keys(), month])].sort().map(key => ({
    jaecoo: production.get(key)?.measurements?.jaecoo,
    heatPump: production.get(key)?.measurements?.heatPump,
    airConditioner: production.get(key)?.measurements?.airConditioner,
    solar: production.get(key)?.measurements?.solar,
    estimatedSolar: production.get(key)?.estimatedSolar,
    month: key, ...calculateMonth(key > cutoffMonth ? {
      ...reportMonth(key),
      use: data.months[key]?.use ?? production.get(key)?.measurements?.home,
      buy: data.months[key]?.buy ?? production.get(key)?.measurements?.grid,
      sold: data.months[key]?.sold ?? production.get(key)?.measurements?.export,
    } : reportMonth(key), effectiveParams(data, key), byMonth.get(key) ?? [],
      sessionPrice, key === latestMonth ? fuel?.price : undefined),
  }));
  const selectedMonths = history.filter(row => scope === "all" || (scope === "year" ? row.month.startsWith(month.slice(0, 4)) : row.month === month));
  const metrics = totals(selectedMonths);
  const current = history.find(row => row.month === month);
  const yearRows = history.filter(row => row.month.startsWith(selectedYear));
  const vehicleRows = selectedMonths.filter(row => row.distance > 0 && present(row.chargingCost) && present(row.dieselCost));
  const vehicleDistance = sum(vehicleRows.map(row => row.distance));
  const historicalFuel = monthData.historicalDiesel ?? monthData.source?.[24];
  const comparisonFuel = effective.diesel ?? (historicalFuel > 0 ? historicalFuel : (month === latestMonth ? fuel?.price : null) ?? dieselReference.price);
  const dieselUnit = effective.dieselConsumption > 0 ? comparisonFuel * effective.dieselConsumption / 100 : null;
  const loadRows = field => (jaecoo?.key === jaecooYears ? jaecoo.rows ?? [] : []).flatMap(row => {
    const key = row.bucket.slice(0,7);
    if (scope === "month" && key !== month) return [];
    if (scope === "year" && !key.startsWith(selectedYear)) return [];
    const energy = row.measurements?.[field];
    const rate = tariff(key).rate;
    return present(energy) ? [{ key, rate, energy, cost:present(rate) ? energy*rate : null }] : [];
  });
  const missingLoads=jaecoo?.failed?.filter(key=>scope==="all"||(scope==="month"?month===key:key.startsWith(selectedYear)))??[];
  const jaecooRows = loadRows("jaecoo");
  const liveFuelUsed = fuel && selectedMonths.some(row=>row.month===latestMonth && row.dieselReferenceUsed);
  const referenceUsed = selectedMonths.some(row=>row.dieselReferenceUsed && (row.month!==latestMonth || !fuel));
  const costPer100 = (distance, cost) => {
    const comparable = selectedMonths.filter(row => row[distance] > 0 && present(row[cost]));
    const km = comparable.reduce((total,row)=>total+row[distance],0);
    return km ? comparable.reduce((total,row)=>total+row[cost],0) * 100 / km : null;
  };
  const capital = present(effective.cost) ? effective.cost * (1 - effective.deduction / 100) : null;
  const plantRecovery = recovery(history.filter(row => row.month <= latestMonth), latestMonth, "saving", capital);
  const carRecovery = recovery(history.filter(row => row.month <= latestMonth), latestMonth, "carSaving", effective.carPremium);
  const toReview=allCharges.filter(session=>sessionPrice(session)===null);
  const reviewed=allCharges.filter(session=>sessionPrice(session)!==null);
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
    <header className={styles.header}><div><span className={styles.brand}>ESYY ENERGY</span><h1>Bilancio</h1></div>
      <label>Mese <input type="month" value={month} onChange={event=>event.target.value&&setMonth(event.target.value)} /></label></header>
    <nav className={styles.menu} aria-label="Sezioni bilancio">{sections.map((name,i)=><button key={name} type="button" aria-current={tab===i?"page":undefined} onClick={()=>setTab(i)}>{name}</button>)}</nav>
    <p className={styles.status} role="status">{notice}</p>
    <section className={styles.panel} onTouchStart={e=>{touch.current=e.target.closest("input,button,select,textarea,summary")?null:[e.touches[0].clientX,e.touches[0].clientY];}} onTouchEnd={e=>{
      if(!touch.current)return;
      const dx=e.changedTouches[0].clientX-touch.current[0],dy=e.changedTouches[0].clientY-touch.current[1];
      if(Math.abs(dx)>65&&Math.abs(dx)>2*Math.abs(dy))setTab(i=>Math.max(0,Math.min(sections.length-1,i+(dx<0?1:-1))));
      touch.current=null;
    }}>
      {tab===1 && <Analysis month={month} history={history} rates={date=>effectiveParams(data,date)} sessions={[...charges.values()].map(x=>({...x,home:x.home===true||data.places[placeKey(x.place)]==="home",price:sessionPrice(x)}))}
        odometer={odometer??[]} open={()=>setTab(5)} tariff={tariff} fuel={fuel}/>}
      {tab===0 && <>
        <section className={styles.monthly} aria-label="KPI mensili">
          <h2>{monthLabel(month)}</h2>
          <Savings row={current} />
          <article className={styles.kpi}>
            <h3>Costo per kWh consumato</h3>
            <dl className={styles.kpiPair}>
              <div><dt>Con FV</dt><dd>{formatMetric(current.actualUnit, "€/kWh")}</dd><small>{costSource(current)}</small></div>
              <div><dt>Senza FV</dt><dd>{formatMetric(current.baselineUnit, "€/kWh")}</dd><small>Stima alla tariffa di acquisto</small></div>
            </dl>
            <Trends rows={monthlyComparisons(history, month, "actualUnit")} unit="€/kWh" />
          </article>
          <div className={styles.meterGrid}>
            <article className={styles.kpi}>
              <h3>Produzione FV</h3>
              <strong className={styles.meterValue}>{formatMetric(current.solar, "kWh")}</strong>
              <small>{current.estimatedSolar ? "Copertura parziale · include stime dell’11 e 12 dicembre" :
                present(current.solar) ? "Dai campioni disponibili" : "Produzione non disponibile"}</small>
              <Trends rows={monthlyComparisons(history, month, "solar")} unit="kWh" higherIsBetter />
            </article>
            {[["use", "Consumato"], ["buy", "Acquistato"], ["sold", "Venduto"]].map(([field, label]) =>
              <article className={styles.kpi} key={field}>
                <h3>{label}</h3><strong className={styles.meterValue}>{formatMetric(current[field], "kWh")}</strong>
                <Trends rows={monthlyComparisons(history, month, field)} unit="kWh" higherIsBetter={field === "sold"} />
              </article>)}
          </div>
          {missing.length > 0 && <div className={styles.missing}>
            {missing.map(label => <button key={label} onClick={() => setTab(label === "Ricavo GSE" ? 4 : 3)}>{label === "Ricavo GSE" ? "Registra conto GSE" : "Registra bolletta"}</button>)}
          </div>}
        </section>
        <section className={styles.longTerm} aria-label="KPI annuali e totali">
          <h2>Anno e storico</h2>
          <div className={styles.comparisonGrid}>
            <PeriodSummary title={selectedYear} rows={yearRows} />
            <PeriodSummary title="Tutto lo storico" rows={history} />
          </div>
          <Report title="Ammortamento FV" main="Risparmio complessivo" field="saving" metrics={totals(history)} rows={history}
            amortization={plantRecovery} estimated={history.some(row => present(row.saving) && row.estimated)} items={[]} />
        </section>
        {month === cutoffMonth && <p className={styles.storage}>
          Per i valori importati di dicembre, il Bilancio parte dal foglio del 10/12 alle 19:22 e aggiunge le stime Solarman fino all’11/12 alle 16:55.
          Le misure Afore disponibili coprono il buco dell’export e proseguono dopo le 16:55. Gli intervalli privi di misure restano scoperti.
          {cloudEnabled && (afore?.error ? " Alcune misure Afore sono temporaneamente indisponibili."
            : !afore ? " Caricamento delle misure Afore…" : "")}
        </p>}
        <p className={styles.storage}>Il capitale FV è al netto della detrazione nominale. La previsione usa la media dei mesi chiusi disponibili negli ultimi 12 mesi, con almeno tre mesi di dati confrontabili.</p>
        {series.some(item=>present(item.value))&&<section className={styles.card}><h2>Risparmio mensile</h2><div className={styles.graph}>
          {series.map(item=><button type="button" className={styles.graphMonth} key={item.date} onClick={()=>setMonth(item.date)} aria-label={`${item.date}: ${money(item.value)}`} aria-pressed={month===item.date}>
            <span className={styles.track}><span style={{height:`${present(item.value)?Math.max(4,Math.abs(item.value)/scale*100):0}%`}} data-negative={item.value<0}/></span><span>{item.date.slice(5)}/{item.date.slice(2,4)}</span></button>)}</div></section>}
        {monthData.source && <details className={styles.card}><summary>Riga originale del foglio</summary><dl>{data.headings.slice(2).map((label,i)=>label&&monthData.source[i+2]!==""&&monthData.source[i+2]!=null&&<div key={i}><dt>{label}</dt><dd>{typeof monthData.source[i+2]==="number"?number.format(monthData.source[i+2]):monthData.source[i+2]}</dd></div>)}</dl></details>}
        <p className={styles.storage}>Questa versione salva il bilancio nel browser. <button onClick={exportBalance}>Esporta una copia</button></p>
      </>}
      {tab===2 && <form className={styles.card} key={month} onSubmit={e=>{e.preventDefault(); const next={...monthData}; for(const [key] of meterEntries)next[key]=readNumber(e.currentTarget,key);save({...data,months:{...data.months,[month]:next}});}}>
        <h2>Misure fotovoltaico</h2><div className={styles.inputs}>{meterEntries.map(([key,label])=><label key={key}>{label}<input name={key} type="number" step="any" min="0" defaultValue={monthData[key]??""} /></label>)}</div><button>Salva mese</button>
      </form>}
      {documents[sections[tab]] && <DocumentList key={sections[tab]} config={documents[sections[tab]]}
        months={data.months} selectedMonth={month} onSave={(key, values) =>
          save({ ...data, months: { ...data.months, [key]: { ...data.months[key], ...values } } })} />}
      {[6,7].includes(tab)&&<div className={styles.period}>
        {missingLoads.length>0&&<span role="alert">Dati incompleti · {missingLoads.map(monthLabel).join(", ")}</span>}
        <button type="button" onClick={()=>{setJaecoo(null);setRetry(v=>v+1);}}>Aggiorna consumi</button>
      </div>}
      {[5,6,7].includes(tab) && <article className={styles.card}>
        <h2>Costo con FV · {monthLabel(month)}</h2>
        <strong>{tariffLabel(month)}</strong>
        <p>Per ogni mese senza bolletta usiamo la media dei tre mesi precedenti. Quando inserisci la bolletta, i consumi domestici di quel mese vengono ricalcolati.</p>
      </article>}
      {tab===5 && <>
        <TeslaAppSummary rows={teslaAppSummaries} />
        <div className={styles.period} aria-label="Periodo del bilancio">{[["month","Mese"],["year","Anno"],["all","Tutto lo storico"]].map(([value,label]) => <button key={value} aria-pressed={scope===value} onClick={()=>setScope(value)}>{label}</button>)}</div>
          <Comparison title="Tesla · costo per km" unit="€/km"
            actual={vehicleDistance ? sum(vehicleRows.map(row=>row.chargingCost))/vehicleDistance : null}
            baseline={vehicleDistance ? sum(vehicleRows.map(row=>row.dieselCost))/vehicleDistance : scope === "month" ? dieselUnit : null}
            actualLabel="Tesla" baselineLabel="Auto a gasolio"
            actualSource={vehicleRows.some(row=>!present(row.km)) ? "Ricariche e km in parte stimati" : "Costi di ricarica sui km registrati"}
            baselineSource="Stima da l/100 km e prezzo del gasolio" coverage={vehicleRows.length} count={selectedMonths.length} />
        <Report title="Tesla e gasolio" main="Risparmio sul rifornimento" field="carSaving" metrics={{
          ...metrics,
          evPer100:{ value:costPer100("distance","chargingCost"), covered:selectedMonths.filter(row=>row.distance>0&&present(row.chargingCost)).length },
          dieselPer100:{ value:costPer100("distance","dieselCost"), covered:selectedMonths.filter(row=>row.distance>0&&present(row.dieselCost)).length },
        }} rows={selectedMonths}
          amortization={carRecovery} estimated items={[
            ["km","Distanza registrata","km"],["estimatedKm","Distanza stimata dal foglio","km"],["ledgerEnergy","Energia totale ricariche","kWh"],["sessionEnergy","Sessioni registrate","kWh"],
            ["chargingCost","Spesa totale ricariche"],["knownSessionCost","Costi delle sessioni note"],["dieselCost","Spesa stimata a gasolio"],
            ["evPer100","Tesla · costo ogni 100 km"],["dieselPer100","Gasolio · costo ogni 100 km"],
          ]}/>
        {liveFuelUsed && <p className={styles.storage}>Gasolio self in Veneto {fuel.price.toLocaleString("it-IT")} €/l · {fuel.date.split("-").reverse().join("/")} · <a href={fuel.source || "https://www.mimit.gov.it/index.php/it/open-data/elenco-dataset/carburanti-prezzi-praticati-e-anagrafica-degli-impianti"}>{fuel.source ? "Rilevazione MIMIT ripubblicata" : "Media calcolata sui dati MIMIT"}</a>.</p>}
        {referenceUsed && <p className={styles.storage}>Gasolio self di riferimento {dieselReference.price.toLocaleString("it-IT")} €/l · rilevazione del {dieselReference.date}. <a href="https://prezzomediocarburanti.it/regioni/veneto/">Fonte</a></p>}

        <form className={styles.card} key={`monthly-car-${month}`} onSubmit={event => {
          event.preventDefault();
          const next = { ...monthData };
          for (const key of ["km", "ev", "totalChargingCost"]) next[key] = readNumber(event.currentTarget, key);
          next.sessionsComplete = new FormData(event.currentTarget).has("sessionsComplete");
          save({ ...data, months: { ...data.months, [month]: next } });
        }}><h2>Totali del mese</h2><div className={styles.inputs}>{[["km","Distanza (km)"],["ev","Energia di ricarica (kWh)"],["totalChargingCost","Costo di tutte le ricariche (€)"]].map(([key,label])=><label key={key}>{label}<input name={key} type="number" step="any" min="0" defaultValue={monthData[key]??""}/></label>)}</div><label className={styles.checkLine}>
          <input type="checkbox" name="sessionsComplete" defaultChecked={monthData.sessionsComplete} />
          Ho registrato tutte le ricariche del mese. Usa le sessioni per calcolare i totali.
        </label><button>Salva totali</button></form>
        <section className={styles.card}>
          <h2>Chilometri Tesla</h2>
          {present(monthData.km) && <p>Km del foglio: <strong>{number.format(monthData.km)} km</strong></p>}
          {newestDistance && <p>Contachilometri del {ledgerDate.format(new Date(newestDistance.sample_timestamp))}: <strong>{number.format(newestDistance.odometer_km)} km</strong></p>}
          {knownDistance && <p>Tra il {ledgerDate.format(new Date(oldestDistance.sample_timestamp))} e il {ledgerDate.format(new Date(newestDistance.sample_timestamp))}: <strong>{number.format(newestDistance.odometer_km - oldestDistance.odometer_km)} km</strong></p>}
          {odometer === null ? <p>Letture Tesla momentaneamente indisponibili.</p>
            : !newestDistance && <p>Nessuna lettura del contachilometri per il mese selezionato.</p>}
        </section>
        <div className={styles.card}><h2>Completa i dati delle ricariche</h2>
          <p>Indica il costo effettivo delle ricariche fuori casa o assegna una regola al luogo. Le ricariche a casa seguono la tariffa con FV del periodo.</p>
          <p>{present(monthData.ev)?`Storico mensile: ${number.format(monthData.ev)} kWh di ricarica${present(monthData.suc)?`, ${number.format(monthData.suc)} kWh Supercharger`:""}.`:""}</p>
          <label>Importa sessioni JSON<input type="file" accept=".json,application/json" onChange={importCharges}/></label>
          <p>Formato: array con id, date (AAAA-MM-GG), place, kwh e costo opzionale in cost.</p>
          {teslaSessions === null && <p>Storico Tesla momentaneamente indisponibile.</p>}
          <div className={styles.period} aria-label="Filtra le ricariche">
            <button type="button" aria-pressed={sessionFilter === "missing"} onClick={() => setSessionFilter("missing")}>Da completare ({toReview.length})</button>
            <button type="button" aria-pressed={sessionFilter === "all"} onClick={() => setSessionFilter("all")}>Tutte ({allCharges.length})</button>
          </div>
          {allCharges.length===0 ? <p>Nessuna sessione per questo mese.</p>
            : sessionFilter === "missing" && !toReview.length ? <p>Tutte le sessioni registrate hanno un costo.</p> : null}

          {(sessionFilter === "missing" ? toReview : [...toReview, ...reviewed]).map(s=><form key={s.id} className={styles.session} onSubmit={e=>{
            e.preventDefault();
            const form = e.currentTarget;
            const place = new FormData(form).get("place")?.trim() || s.place;
            const cost = (s.home===true ? "home" : data.places[placeKey(s.place)]) === "home" ? s.cost : readNumber(form, "cost");
            save({...data,sessions:[...data.sessions.filter(item=>item.id!==s.id),{...s,place,cost}]});
          }}>
            <span>{s.date} · {s.place} · {number.format(s.kwh)} kWh · {sessionPrice(s)===null
              ? (s.home===true ? "home" : data.places[placeKey(s.place)]) === "home" ? "Costo per kWh del mese mancante" : "Costo da inserire"
              : money(sessionPrice(s))}{s.partial_start && " · avvio non osservato"}</span>
            {s.source === "tesla_charge_telemetry" && s.home !== true &&
              <label>Luogo<input name="place" defaultValue={s.place} required /></label>}
            {(s.home===true ? "home" : data.places[placeKey(s.place)]) !== "home" && <>
              <label>Costo effettivo (€)<input name="cost" type="number" step=".01" min="0" defaultValue={s.cost??""}/></label><button>Salva costo</button>
            </>}
          </form>)}
        </div>
        <form className={styles.card} key={month} onSubmit={e=>{e.preventDefault();const form=e.currentTarget, values=new FormData(form);const date=values.get("date"), place=values.get("place").trim();if(!place)return;
          save({...data,sessions:[...data.sessions,{id:crypto.randomUUID(),date,place,kwh:readNumber(form,"kwh"),cost:readNumber(form,"cost")}]});setMonth(date.slice(0,7));form.reset();}}>
          <h2>Aggiungi sessione</h2><div className={styles.inputs}><label>Data<input name="date" type="date" required/></label><label>Luogo<input name="place" required placeholder="Casa, Lidl, stazione…"/></label>
          <label>Energia (kWh)<input name="kwh" type="number" step=".01" min="0" required/></label><label>Costo effettivo (€)<input name="cost" type="number" step=".01" min="0"/></label></div><button>Aggiungi</button>
        </form>
        <form className={styles.card} onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget),place=f.get("place").trim().toLocaleLowerCase("it");if(place)save({...data,places:{...data.places,[place]:f.get("rule")}});}}>
          <h2>Regole per luogo</h2><div className={styles.inputs}><label>Luogo<input name="place" required/></label><label>Costo<select name="rule"><option value="free">Gratuito</option><option value="home">Tariffa domestica con FV</option><option value="manual">Da indicare per ogni ricarica</option></select></label></div>
          <button>Salva regola</button><ul>{Object.entries(data.places).map(([name,value])=><li key={name}>{name} · {{free:"Gratuito",home:"Tariffa domestica con FV",manual:"Costo manuale"}[value]}</li>)}</ul>
        </form>
      </>}
      {tab===6 && <>
        <div className={styles.period} aria-label="Periodo del bilancio">{[["month","Mese"],["year","Anno"],["all","Tutto lo storico"]].map(([value,label]) => <button key={value} aria-pressed={scope===value} onClick={()=>setScope(value)}>{label}</button>)}</div>
          <article className={styles.comparison}><h2>Jaecoo · ricarica a casa</h2>
            <strong className={styles.kpiValue}>{money(sum(jaecooRows.map(row=>row.cost)))}</strong>
            <p>{jaecooRows.some(row=>present(row.cost)) ? "Energia misurata × tariffa domestica con FV" : "Costo stimato dalle misure Shelly"}</p>
            <p>{jaecooRows.length ? `${number.format(sum(jaecooRows.map(row=>row.energy)))} kWh stimati dai campioni`
              : jaecoo?.key === jaecooYears && missingLoads.length ? "Misure temporaneamente indisponibili" : "Nessun dato disponibile per il periodo"}</p>
            {jaecooRows.some(row=>!present(row.cost)) && <small>Per alcuni mesi manca il costo per kWh con FV.</small>}
          </article>
      </>}
      {tab===7 && <>
        <div className={styles.period} aria-label="Periodo del bilancio">{[["month","Mese"],["year","Anno"],["all","Tutto lo storico"]].map(([value,label]) => <button key={value} aria-pressed={scope===value} onClick={()=>setScope(value)}>{label}</button>)}</div>
          {[["heatPump","Pompa di calore"],["airConditioner","Climatizzatore"]].map(([field,label])=>{
            const rows=loadRows(field);
            const complete=rows.length>0&&rows.every(row=>present(row.cost));
            const cost=complete?sum(rows.map(row=>row.cost)):null;
            return <article className={styles.comparison} key={field}>
              <h2>{label}</h2>
              <strong className={styles.kpiValue}>{cost>0&&cost<0.005?"< 0,01 €":money(cost)}</strong>
              {rows.length ? <>
                <p>{sum(rows.map(row=>row.energy)).toLocaleString("it-IT",{maximumFractionDigits:4})} kWh · dai campioni Shelly</p>
                {!complete&&<small>Tariffa con FV mancante per {rows.filter(row=>!present(row.cost)).map(row=>monthLabel(row.key)).join(", ")}</small>}
                {rows.map(row=><p key={row.key}>{monthLabel(row.key)} · {tariff(row.key).source} · {row.energy.toLocaleString("it-IT",{maximumFractionDigits:4})} kWh × {present(row.rate)?row.rate.toLocaleString("it-IT",{maximumFractionDigits:4})+" €/kWh":"—"} · {row.cost>0&&row.cost<0.005?"< 0,01 €":money(row.cost)}</p>)}
              </>:<p>{jaecoo?.key!==jaecooYears?"Caricamento…":missingLoads.length?"Lettura non disponibile":"Nessuna misura nel periodo"}</p>}
            </article>;
          })}
          <p>Tariffa domestica con FV calcolata mese per mese. Questi costi sono già inclusi nella spesa di casa. Misure dal 13 dicembre 2026, ore 14:03.</p>
      </>}
      {tab===8 && <>
        <form className={styles.card} key={month} onSubmit={e=>{e.preventDefault(); const f=e.currentTarget;save({...data,params:{...data.params,cost:readNumber(f,"cost"),deduction:readNumber(f,"deduction")??50,carPremium:readNumber(f,"carPremium"),dieselConsumption:readNumber(f,"dieselConsumption")},rates:{...data.rates,[month]:{buy:readNumber(f,"buy"),sell:readNumber(f,"sell"),diesel:readNumber(f,"diesel")}}});}}>
          <h2>Impianto e tariffe</h2><p>Le tariffe entrano in vigore dal mese selezionato.</p><div className={styles.inputs}>
          {[[ "cost","Costo impianto (€)"],["deduction","Detrazione (%)"],["buy","Acquisto (€/kWh)"],["sell","Immissione stimata (€/kWh)"],["diesel","Gasolio (€/l)"],["dieselConsumption","Consumo auto diesel (l/100 km)"],["carPremium","Sovrapprezzo Tesla rispetto al diesel (€)"]].map(([key,label])=><label key={key}>{label}<input name={key} type="number" min="0" max={key==="deduction"?100:undefined} step="any" defaultValue={effective[key]??""}/></label>)}</div><button>Salva parametri</button>
        </form>
        <div className={styles.card}><h2>Importa lo storico del foglio</h2><label>File storico JSON<input type="file" accept=".json,application/json" onChange={importHistory}/></label></div>
      </>}
    </section>
    <EnergyNav current="balance" />
  </main>;
}

function TeslaAppSummary({rows}) {
  if (rows?.length === 0) return null;
  return <details className={styles.card}>
    <summary>Riepiloghi storici dell’app Tesla</summary>
    <p>{rows ? "La spesa è quella indicata da Tesla. Questi riepiloghi si sovrappongono e sono consultabili a parte dai totali del Bilancio."
      : "Riepiloghi temporaneamente indisponibili."}</p>
    <div className={styles.comparisonGrid}>
      {rows?.map(row => <article key={row.sample_timestamp} className={styles.kpi}>
        <h3>{row.title}</h3>
        <strong className={styles.meterValue}>{formatMetric(row.energy, "kWh")}</strong>
        <dl className={styles.trends}>
          {[["Casa", row.home], ["Supercharger", row.supercharger], ["Altro", row.other]].map(([label, energy]) =>
            <div key={label}><dt>{label}</dt><dd>{formatMetric(energy, "kWh")}</dd></div>)}
          <div><dt>Spesa secondo Tesla</dt><dd>{money(row.spending)}</dd></div>
        </dl>
      </article>)}
    </div>
  </details>;
}

function formatMetric(value, unit) {
  if (!present(value)) return "—";
  if (!unit) return money(value);
  const formatted = unit === "€/kWh"
    ? value.toLocaleString("it-IT", { minimumFractionDigits: 3, maximumFractionDigits: 3 })
    : number.format(value);
  return `${formatted} ${unit}`;
}

function costSource(row) {
  if (!present(row.net)) return "Dati insufficienti";
  return `${row.billActual ? "Bolletta effettiva" : "Bolletta stimata"} · ${row.gseActual ? "GSE effettivo" : "GSE stimato"}`;
}

function Savings({row}) {
  const ratio = row.baseline > 0 && present(row.net) ? row.net / row.baseline : null;
  const rate = present(ratio) ? 1 - ratio : null;
  return <article className={`${styles.kpi} ${styles.savings}`}>
    <h3>Risparmio mensile</h3>
    <div className={styles.savingsValue} data-negative={row.saving < 0}>
      <strong>{money(row.saving)}</strong>
      {present(rate) && <span>{percent.format(rate)}</span>}
    </div>
    {present(ratio) && <meter aria-label="Spesa con FV rispetto alla stima senza FV"
      min={0} max={Math.max(1, ratio)} value={Math.max(0, ratio)} />}
    <dl className={styles.kpiPair}>
      <div><dt>Costo con FV</dt><dd>{money(row.net)}</dd><small>{costSource(row)}</small></div>
      <div><dt>Costo senza FV</dt><dd>{money(row.baseline)}</dd><small>Stima alla tariffa di acquisto</small></div>
    </dl>
  </article>;
}

function Trends({rows, unit, higherIsBetter = false}) {
  return <dl className={styles.trends}>{rows.map(({label, reference, change, percent: variation}) => {
    const direction = present(change) ? Math.sign(change) : null;
    const outcome = direction ? (direction === (higherIsBetter ? 1 : -1) ? "better" : "worse") : undefined;
    return <div key={label}>
      <dt>{label}{present(reference) && <small>{formatMetric(reference, unit)}</small>}</dt>
      <dd>
        {direction === null ? "N/D" : <>
          <span className={styles.trendValue}>
            <span className={styles.trendIcon} data-outcome={outcome} role="img"
              aria-label={outcome === "better" ? "Favorevole" : outcome === "worse" ? "Sfavorevole" : "Invariato"}>
              {direction > 0 ? "↑" : direction < 0 ? "↓" : "→"}
            </span>
            {change > 0 ? "+" : ""}{formatMetric(change, unit)}
          </span>
          {present(variation) && <small>{percent.format(variation)}</small>}</>}
      </dd>
    </div>;
  })}</dl>;
}

function PeriodSummary({title, rows}) {
  const comparable = rows.filter(row => present(row.saving));
  const comparableTotals = totals(comparable);
  const energy = totals(rows);
  return <article className={styles.kpi}>
    <h3>{title}</h3>
    <strong className={styles.meterValue}>{money(comparableTotals.saving.value)}</strong>
    <small>Risparmio su {comparable.length} {comparable.length === 1 ? "mese confrontabile" : "mesi confrontabili"}
      {comparable.some(row => row.estimated) && " · include stime"}</small>
    <dl className={styles.trends}>
      <div><dt>Produzione FV<small>{rows.some(row => row.estimatedSolar) ? "Parziale · include stime" : "Campioni disponibili"}</small></dt>
        <dd>{formatMetric(sum(rows.map(row => row.solar)), "kWh")}</dd></div>
      {[["net", "Costo con FV"], ["baseline", "Costo senza FV"], ["use", "Consumato", "kWh"],
        ["buy", "Acquistato", "kWh"], ["sold", "Venduto", "kWh"]].map(([key, label, unit]) =>
        <div key={key}><dt>{label}</dt><dd>{formatMetric((unit ? energy : comparableTotals)[key].value, unit)}</dd></div>)}
    </dl>
  </article>;
}

function DocumentList({config, months, selectedMonth, onSave}) {
  const [editor, setEditor] = useState(null);
  const [error, setError] = useState("");
  const records = Object.keys(months).filter(key =>
    present(months[key][config.amount]) || present(months[key][config.energy])).sort().reverse();
  const open = key => { setError(""); setEditor({ key }); };
  const record = editor?.key ? months[editor.key] : null;
  return <section className={styles.kpi}>
    <button type="button" className={styles.primaryAction} onClick={() => open(null)}>{config.add}</button>
    {editor && <form className={styles.documentForm} key={editor.key ?? "new"} onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      const key = editor.key ?? new FormData(form).get("month");
      if (!editor.key && records.includes(key)) {
        setError("È già presente una registrazione per questo mese. Aprila dall’elenco per modificarla.");
        return;
      }
      if (onSave(key, { [config.energy]: readNumber(form, "energy"), [config.amount]: readNumber(form, "amount") })) setEditor(null);
    }}>
      <h3>{record ? `Modifica · ${monthLabel(editor.key)}` : config.add}</h3>
      <div className={styles.inputs}>
        {!record && <label>Mese di competenza<input type="month" name="month" defaultValue={selectedMonth} required /></label>}
        <label>{config.energyLabel} (kWh)<input name="energy" type="number" step="any" min="0" defaultValue={record?.[config.energy] ?? ""} /></label>
        <label>{config.amountLabel} (€)<input name="amount" type="number" step=".01" min="0" defaultValue={record?.[config.amount] ?? ""} required /></label>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className={styles.documentActions}><button type="submit">Salva</button>
        <button type="button" onClick={() => setEditor(null)}>Annulla</button></div>
    </form>}
    {records.length ? <ul className={styles.documentList}>{records.map(key => <li key={key}>
      <button type="button" onClick={() => open(key)} aria-label={`Modifica ${monthLabel(key)}`}>
        <span>{monthLabel(key)}<small>{formatMetric(months[key][config.energy], "kWh")}</small></span>
        <strong>{money(months[key][config.amount])}</strong>
      </button>
    </li>)}</ul> : <p>Nessuna registrazione.</p>}
  </section>;
}

function Comparison({title, actual, baseline, unit, actualLabel, baselineLabel, actualSource, baselineSource, coverage, count}) {
  const show = value => !present(value) ? "—" : unit
    ? `${value.toLocaleString("it-IT", {maximumFractionDigits: 3, minimumFractionDigits: 3})} ${unit}` : money(value);
  const delta = present(actual) && present(baseline) ? baseline - actual : null;
  return <article className={styles.comparison}>
    <h2>{title}</h2>
    <dl>{[[actualLabel,actual,actualSource],[baselineLabel,baseline,baselineSource]].map(([label,value,source]) =>
      <div key={label}><dt>{label}</dt><dd>{show(value)}</dd>{source && <small>{source}</small>}</div>)}</dl>
    <p className={styles.delta} data-negative={delta < 0}>
      {present(delta) ? <><strong>{show(Math.abs(delta))}</strong> {delta < 0 ? "in più" : "risparmiati"}</> : "Confronto non disponibile"}
    </p>
    {coverage < count && <small>{coverage} di {count} mesi confrontabili</small>}
  </article>;
}

function Report({title, main, field, metrics, rows, amortization, estimated, items}) {
  const count = rows.length;
  const primary = metrics[field];
  return <section className={styles.report}>
    <h2>{title}</h2>
    <div className={styles.hero}>
      <div><span>{main}</span><strong>{money(primary.value)}</strong><small>{primary.covered} di {count} mesi con confronto{estimated && primary.covered>0 ? " · valori stimati" : ""}</small></div>
      <div className={styles.recovery}><span>Quota recuperata</span><strong>{present(amortization?.recovered) ? `${number.format(100 * amortization.recovered / amortization.capital)}%` : "—"}</strong>
        {present(amortization?.recovered) && <progress aria-label={`Quota recuperata ${title}`} max="1" value={Math.max(0, Math.min(1, amortization.recovered / amortization.capital))}/>}
        <small>{money(amortization?.recovered)} su {money(amortization?.capital)} · storico complessivo</small>
        <small>{amortization?.reached ? `Recuperato nel ${amortization.reached}` : amortization?.projected ? `Rientro stimato ${amortization.projected}` : "Data di rientro non disponibile"}</small></div>
    </div>
    <dl className={styles.reportMetrics}>{items.map(([key,label,unit]) => {
      const {value,covered} = metrics[key];
      return <div key={key}><dt>{label}</dt><dd>{unit && present(value) ? `${number.format(value)} ${unit}` : money(value)}</dd>
        {covered < count && <small>{covered} di {count} mesi</small>}</div>;
    })}</dl>
    {present(metrics.missingPrices.value) && field === "carSaving" && metrics.missingPrices.value > 0 && <p>{metrics.missingPrices.value} sessioni con costo da completare.</p>}
  </section>;
}

