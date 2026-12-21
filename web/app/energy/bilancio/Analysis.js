import {useEffect,useState} from "react";
import {energyDate,readEnergyDay,readEnergyTotals} from "../use-energy-cloud";
import {homeSeries} from "../../../lib/net-home.mjs";
import {present} from "./metrics.mjs";
import {fromSamples,compare,daily,period,shift,summary,key} from "./analysis.mjs";
import s from "./analysis.module.css";

const fmt=(x,u="")=>present(x)?x.toLocaleString("it-IT",{maximumFractionDigits:2})+u:"—";
const pct=x=>present(x)?fmt(x*100," %"):"—";
const euro=x=>fmt(x," €");
function title(months){
 const [year,m]=months[0].split("-");
 if(months.length===12)return year;
 if(months.length===3)return ({12:"Inverno", "03":"Primavera","06":"Estate","09":"Autunno"})[m]+" "+year+(m==="12"?" / "+months[2].slice(2,4):"");
 return new Date(months[0]+"-15").toLocaleDateString("it-IT",{month:"long",year:"numeric"});
}
async function weatherFor(start,end,signal){
 const recent=start>=shift(energyDate(),-89);
 const host=recent?"api.open-meteo.com/v1/forecast":"archive-api.open-meteo.com/v1/archive";
 const url=new URL("https://"+host);
 url.search=new URLSearchParams({latitude:"45.64",longitude:"11.75",timezone:"Europe/Rome",
  daily:"temperature_2m_mean,shortwave_radiation_sum",start_date:start,end_date:end});
 const res=await fetch(url,{signal});
 if(!res.ok)throw Error();
 const {daily:d}=await res.json();
 return Object.fromEntries(d.time.map((t,i)=>[t,{temp:d.temperature_2m_mean[i],
  sun:present(d.shortwave_radiation_sum[i])?d.shortwave_radiation_sum[i]/3.6:null}]));
}
const metrics=[["saving","Risparmio FV",euro],["baseline","Senza FV",euro],["net","Con FV, al netto GSE",euro],["gse","Ricavo GSE",euro],["use","Consumo"],["buy","Prelievo"],["solar","Produzione"],["sold","Immissione"],["heatPump","Pompa di calore"],["airConditioner","Climatizzatore"],["temp","Temperatura media",x=>fmt(x," °C")],["sun","Irraggiamento",x=>fmt(x," kWh/m²")],["independent","Autonomia",pct],["retained","FV trattenuto",pct]];
function Indicators({item}){
 return <><div className={s.hero}><small>Risparmio fotovoltaico</small><strong>{euro(item.saving)}</strong>
 <div>Con FV {euro(item.net)} · Senza FV {euro(item.baseline)}</div></div>
 <div className={s.grid}>{[["Autonomia",item.independent],["FV trattenuto",item.retained]].map(([label,v])=>
 <div key={label}><small>{label}</small><b>{pct(v)}</b>{present(v)&&<meter aria-label={label} value={v} max="1"/>}</div>)}</div>
 <small>Autonomia stimata dai consumi meno i prelievi. FV trattenuto = produzione meno immissioni, incluso l’accumulo. La batteria può spostare energia tra giorni.</small></>;
}
function Day({month,rates,sessions}){
 const today=energyDate();
 const [date,setDate]=useState(month===today.slice(0,7)?today:month+"-01");
 const [data,set]=useState(null);
 const [meteo,weather]=useState({});
 const [refresh,retry]=useState(0);
 useEffect(()=>{
  if(!date)return;
  const c=new AbortController(),start=shift(date,-28);
  set(null);weather({});
  weatherFor(start,date,c.signal).then(w=>{if(!c.signal.aborted)weather(w)}).catch(()=>{});
  const signal=c.signal;
  async function load(){
   let current=null,failed=false;
   try{
    current=fromSamples(date,await readEnergyDay(signal,date));
   }catch{failed=true}
   if(signal.aborted)return;
   if(!current){
    try{
     current=(await readEnergyTotals(signal,date,"month",shift(date,1))).find(r=>r.bucket===date);
     if(current)failed=false;
    }catch{failed=true}
   }
   if(signal.aborted)return;
   const rows=current?[current]:[];
   set({date,rows:[...rows],failed,loading:!!current});
   if(!current)return;
   let partial=false;
   for(let n=0;n<28&&!signal.aborted;n+=7){
    try{
     const end=shift(date,-n);
     rows.push(...await readEnergyTotals(signal,shift(end,-7),"month",end));
    }catch{partial=true}
    if(!signal.aborted)set({date,rows:[...rows],partial,loading:n<21});
   }
  }
  load();
  return ()=>c.abort();
 },[date,refresh]);
 const rows=homeSeries(data?.date===date?data.rows:[],sessions,"month");
 const day=rows.find(r=>r.bucket===date);
 const w=meteo[date],m=day?.measurements;
 return <>
 <div className={s.picker}><input aria-label="Giorno" type="date" max={today} value={date} onChange={e=>{if(e.target.value&&e.target.value<=today)setDate(e.target.value)}}/>
 <button type="button" onClick={()=>retry(refresh+1)}>Aggiorna</button></div>
 {data?.failed&&<p role="alert">Lettura cloud incompleta. Riprova con Aggiorna.</p>}
 {!data||data.date!==date?<p>Carico le letture del giorno…</p>:data.failed?null:!day?<p>Nessun dettaglio giornaliero disponibile. I totali storici restano consultabili per mese e stagione.</p>:<>
 {day.last&&<small>Ultima lettura · {new Date(day.last).toLocaleTimeString("it-IT",{timeZone:"Europe/Rome"})}</small>}
 <Indicators item={summary([daily(day,rates(date.slice(0,7)))])}/>
 <small>Stima alle tariffe del mese, incluse le immissioni. {date===today?"Giornata in corso. ":""}I totali possono includere ricostruzioni Solarman e intervalli mancanti.</small>
 <div className={s.grid}>{[["Produzione",m.solar],["Consumo",m.home],["Prelievo",m.grid],["Immissione",m.export]].map(([l,x])=><div key={l}><small>{l}</small><b>{fmt(x," kWh")}</b></div>)}</div>
 <h3>Consumi e meteo</h3>
 {data.loading&&<small>Carico i confronti storici…</small>}
 {data.partial&&<small>Storico incompleto per il confronto.</small>}
 <small>Fontaniva · {date===today?"Previsione giornaliera":"Stima giornaliera"} · <a href="https://open-meteo.com/">Open-Meteo</a></small>
 <div>{fmt(w?.temp," °C")} medi · {fmt(w?.sun," kWh/m²")} di sole</div>
 {[["netHome","Casa al netto dei carichi noti"],["heatPump","Pompa di calore"],["airConditioner","Climatizzatore"]].map(([field,label])=>{
  const ref=compare(day,rows,meteo,field);
  return <article key={field} data-high={!!ref?.high}><small>{label}</small><b>{fmt(m[field]," kWh")}</b>
  {!present(m[field])?"Misura assente":!ref?"Confronto non disponibile":<>
   {ref.high?"Consumo elevato · ":date===today?"Finora · ":""}{fmt(m[field]-ref.median," kWh")} rispetto alla mediana di {fmt(ref.median," kWh")} ({ref.n} giorni)</>}</article>;
 })}
 <small>Confronto con almeno 4 giorni nei 28 precedenti, entro 3 °C e 2 kWh/m². Segnalazione se lo scarto supera il 25%, 1 kWh e tre deviazioni assolute mediane. Oggi il confronto è con giorni interi. Letture mancanti o ricariche non registrate possono alterarlo.</small>
 </>}
 </>;
}
function Periods({month,history,scope}){
 const [y,m]=month.split("-").map(Number);
 const [other,choose]=useState(key(y-1,m-1));
 const [climate,update]=useState({});
 useEffect(()=>{
  const controller=new AbortController();
  for(const anchor of new Set([month,other])){
   const months=period(anchor,scope);
   const start=months[0]+"-01";
   const [year,num]=months.at(-1).split("-").map(Number);
   const end=shift(key(year,num)+"-01",-1);
   if(end>=energyDate())continue;
   weatherFor(start,end,controller.signal).then(result=>{
    const days=Object.values(result);
    if(controller.signal.aborted||days.length!==(Date.parse(end)-Date.parse(start))/86400000+1||
      days.some(d=>!present(d.temp)||!present(d.sun)))return;
    update(old=>({...old,[anchor]:{temp:days.reduce((a,d)=>a+d.temp,0)/days.length,
     sun:days.reduce((a,d)=>a+d.sun,0)}}));
   }).catch(()=>{});
  }
  return ()=>controller.abort();
 },[month,other,scope]);
 const groups=[month,other].map(anchor=>{
  const months=period(anchor,scope);
  const rows=months.map(k=>history.find(r=>r.month===k)).filter(r=>present(r?.use));
  const result={...summary(rows),...climate[anchor]};
  if(months.includes("2026-12"))result.solar=result.retained=null;
  return {months,rows,result,label:title(months),complete:rows.length===months.length&&months.at(-1)<energyDate().slice(0,7)};
 });
 const [a,b]=groups;
 const ok=a.complete&&b.complete&&a.label!==b.label;
 return <>
 <h3>{a.label}</h3>
 <Indicators item={a.result}/>
 <div className={s.picker}><label>Confronta con <input type="month" value={other} max={energyDate().slice(0,7)} onChange={e=>e.target.value&&choose(e.target.value)}/></label>
 {scope==="season"&&<button type="button" onClick={()=>choose(key(y,m-7))}>6 mesi prima</button>}
 <button type="button" onClick={()=>choose(key(y-1,m-1))}>Anno prima</button></div>
 <div className={s.grid}>{groups.map((g,i)=><div key={i}><b>{g.label}</b><small>{g.rows.length}/{g.months.length} mesi con dati · {g.rows.filter(r=>!r.estimated&&present(r.saving)).length} con bolletta e GSE</small></div>)}</div>
 {ok&&present(a.result.saving)&&present(b.result.saving)?<article>Variazione del risparmio<b>{euro(a.result.saving-b.result.saving)}</b></article>:<small>Scarto disponibile per periodi diversi, conclusi e con tutti i mesi valorizzati. I totali parziali includono solo i mesi disponibili.</small>}
 {metrics.map(([field,label,format=x=>fmt(x," kWh")])=>{
  const max=Math.max(...groups.map(g=>Math.abs(g.result[field]??0)),.01);
  return <div key={field}><small>{label}</small><div className={s.grid}>{groups.map(({result:r},i)=><div key={i}><b>{format(r[field])}</b>{present(r[field])&&r[field]>=0&&<meter aria-label={label+" "+groups[i].label} value={r[field]} max={max}/>}</div>)}</div></div>;
 })}
 <small>Il primo periodo segue il mese in alto. Inverno da dicembre a febbraio, estate da giugno ad agosto. Le tariffe del Bilancio integrano i documenti mancanti. Lo storico mensile include i recuperi già disponibili. Meteo dei periodi conclusi da <a href="https://open-meteo.com/">Open-Meteo</a>. Produzione parziale di dicembre 2026 esclusa dagli indicatori solari. La presenza di un mese non garantisce letture continue.</small>
 </>;
}
export default function Analysis(props){
 const [scope,set]=useState("day");
 return <section className={s.box}>
 <div className={s.tabs}>{Object.entries({day:"Giorno",month:"Mese",season:"Stagione",year:"Anno"}).map(([v,l])=><button type="button" aria-pressed={scope===v} onClick={()=>set(v)} key={v}>{l}</button>)}</div>
 {scope==="day"?<Day key={props.month} {...props}/>:<Periods key={scope+props.month} {...props} scope={scope}/>}
 </section>;
}
