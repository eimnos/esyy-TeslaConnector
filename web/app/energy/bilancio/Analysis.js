import {useEffect,useState} from "react";
import {energyDate,readEnergyDay,readEnergyTotals} from "../use-energy-cloud";
import {homeSeries} from "../../../lib/net-home.mjs";
import {mobility,fleetTotals} from "./mobility.mjs";
import {dieselReference,present} from "./metrics.mjs";
import {profile,fromSamples,compare,daily,period,shift,summary,key} from "./analysis.mjs";
import s from "./analysis.module.css";

const fmt=(x,u="")=>present(x)?x.toLocaleString("it-IT",{maximumFractionDigits:2})+u:"—";
const pct=x=>present(x)?fmt(x*100," %"):"—";
const euro=x=>present(x)?x.toLocaleString("it-IT",{style:"currency",currency:"EUR"}):"—";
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
const metrics=[["saving","Risparmio FV",euro],["tesla","Tesla · risparmio sul diesel",euro],["carCost","Tesla · ricariche",euro],["diesel","Gasolio equivalente",euro],["km","Tesla · distanza equivalente",x=>fmt(x," km")],["baseline","Senza FV",euro],["net","Con FV, al netto GSE",euro],["gse","Ricavo GSE",euro],["use","Consumo"],["buy","Prelievo"],["solar","Produzione"],["sold","Immissione"],["heatPump","Pompa di calore"],["airConditioner","Climatizzatore"],["temp","Temperatura media",x=>fmt(x," °C")],["sun","Irraggiamento",x=>fmt(x," kWh/m²")],["independent","Autonomia",pct],["retained","FV trattenuto",pct]];
function Indicators({item:i,source}){
 const rate=i.baseline>0&&present(i.saving)?i.saving/i.baseline:null;
 return <>
 <div className={s.hero}>
 <div className={s.line}><span>{i.saving<0?"Spesa extra con FV":"Risparmio con FV"}</span><small>{source}</small></div>
 <div className={s.total}><strong>{present(i.saving)?euro(Math.abs(i.saving)):"—"}</strong>{present(rate)&&<span>{pct(Math.abs(rate))} {rate<0?"in più":"in meno"}</span>}</div>
 <div className={s.pair}><div><small>Senza pannelli</small><b>{euro(i.baseline)}</b></div><div><small>Spesa netta con FV</small><b>{euro(i.net)}</b></div></div>
 <details><summary>Come si calcola?</summary>Il costo senza pannelli è il consumo totale alla tariffa di acquisto. Con i pannelli, dai {euro(i.bill)} di spesa di rete si sottraggono {euro(i.gse)} di ricavi per l’energia venduta. La differenza fra i due costi è il risparmio. { !present(i.saving)&&"Mancano letture o tariffe per completare il calcolo."}</details>
 </div>
 <div className={s.card}>
 <h3>Come hai usato il sole</h3>
 {[[i.independent,"Autonomia",i.use,i.buy,"di consumo coperti senza acquistare energia"],[i.retained,"Produzione trattenuta",i.solar,i.sold,"prodotti e non immessi in rete"]].map(([ratio,label,all,out,why],n)=>
 <div className={s.ringRow} key={label}>
 <div className={s.ring} style={{"--arc":(ratio??0)*360+"deg","--tone":n?"#cb8419":"#16815e"}}><span>{present(ratio)?Math.round(100*ratio)+"%":"—"}</span></div>
 <div><b>{label}</b><small>{present(ratio)?fmt(all-out)+" su "+fmt(all)+" kWh "+why:all===0?"Nessuna energia nel periodo":"Dati insufficienti per il rapporto"}</small></div>
 </div>)}
 <details><summary>Che ruolo ha la batteria?</summary>La prima stima sottrae i prelievi dai consumi, la seconda sottrae le immissioni dalla produzione. La batteria può accumulare energia oggi e restituirla domani. Queste percentuali non misurano il solo consumo diretto.</details>
 </div></>;
}

function Profile({points}){
 const [index,pick]=useState(null);
 if(!points?.length)return null;
 const peak=Math.max(1,...points.flatMap(p=>[p.home??0,p.solar??0]));
 const pos=t=>t*320/1440;
 const selected=index===null?null:points[index];
 const fields=[["solar","Produzione","#a45c00"],["home","Consumo","#087451"]];
 const select=e=>{
  const r=e.currentTarget.getBoundingClientRect();
  const t=(e.clientX-r.left)/r.width*1440;
  pick(points.reduce((best,p,j)=>Math.abs(p.t-t)<Math.abs(points[best].t-t)?j:best,0));
 };
 return <div className={s.card}>
 <div className={s.line}><h3>Potenza nella giornata</h3><small>{selected?.label??"kW"}</small></div>
 <div className={s.legend}>{fields.map(([id,label,color])=><span key={id} style={{color}}>● {label} {selected&&fmt(selected[id]," kW")}</span>)}</div>
 <div className={s.plot} role="slider" aria-label="Orario del grafico" tabIndex={0} aria-valuemin={0} aria-valuemax={points.length-1} aria-valuenow={index??0} aria-valuetext={selected?.label??points[0].label}
 onKeyDown={e=>{if(["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();pick(Math.max(0,Math.min(points.length-1,(index??0)+(e.key==="ArrowLeft"?-1:1))))}}}
 onPointerDown={select} onPointerMove={e=>{if(e.buttons)select(e)}} onTouchStart={e=>e.stopPropagation()}>
 <svg viewBox="0 0 320 125" width="100%" aria-hidden="true">
 {[0,.5,1].map(n=><g key={n}><path d={"M0 "+(117-n*100)+"H320"} stroke="#d3e2d6" strokeDasharray="3 3"/><text x="0" y={13+(1-n)*100} fill="#415e53" fontSize="10">{fmt(peak*n)}</text></g>)}
 {fields.map(([id,,color])=>{
 let prev=null;
 const d=points.map(p=>{
 if(!present(p[id])){prev=null;return ""}
 const cmd=prev!==null&&p.t-prev===10?"L":"M";prev=p.t;
 return cmd+pos(p.t)+" "+(117-100*p[id]/peak);
 }).join(" ");
 return <path key={id} d={d} fill="none" stroke={color} strokeLinejoin="round" strokeWidth="2"/>;
 })}
 {selected&&<path d={"M"+pos(selected.t)+" 12v105"} stroke="#25483c" strokeDasharray="3 2"/>}
 </svg></div>
 <div className={s.line}>{["00","06","12","18","24"].map(x=><small key={x}>{x}</small>)}</div>
 <small>Tocca la curva per leggere le medie di 10 minuti. Dove la linea arancio supera la verde, il fotovoltaico produce più di quanto consuma la casa.</small>
 </div>;
}
function Cars({v,open,day=false,readings=[]}){
 const delta=present(v.diesel)&&present(v.known)?v.diesel-v.known:null;
 const unit=x=>v.distance>0&&present(x)?euro(100*x/v.distance):"—";
 const start=readings.at(-1),end=readings[0];
 return <div className={s.card}>
 <div className={s.line}><h3>Tesla o diesel?</h3><small>{day?"Ricariche del giorno":v.partial?"Dati parziali":"Costi energetici"}</small></div>
 {v.distance>0?<><div className={s.carDelta}>
 <small>{v.missing?"Differenza prima dei costi mancanti":delta<0?"Spesa extra Tesla":"Risparmio Tesla stimato"}</small>
 <strong>{present(delta)?euro(v.missing?delta:Math.abs(delta)):"—"}</strong>
 <div>{fmt(v.distance," km")} {v.estimated?"· percorrenza stimata":"· registrati"}</div>{v.litres>0&&<small>Diesel · {fmt(v.litres," l/100 km")} · {fmt(v.price," €/l")}</small>}</div>
 <div className={s.grid}>{[["Ricariche",v.cost],["Gasolio",v.diesel]].map(([label,x])=><div key={label}><small>{label}</small><b>{euro(x)}</b><small>{unit(x)} / 100 km</small></div>)}</div>
 {v.missing>0&&<div className={s.weather}>Costi noti {euro(v.known)}. Mancano i prezzi di {v.missing} ricariche esterne da sottrarre. <button type="button" onClick={open}>Completa in Tesla</button></div>}
 <small>Energia caricata · {fmt(v.energy," kWh")} {present(v.home)&&"("+fmt(v.home)+" a casa, "+fmt(v.outside)+" fuori)"}</small>
 {v.partial&&<small>Solo dati disponibili. Verifica le sessioni in Tesla prima di considerare completo il periodo.</small>}
 {present(v.combined)&&<div className={s.weather}><b>FV e Tesla insieme · {euro(v.combined)}</b><br/>Rispetto alla stessa casa senza pannelli e agli stessi km a gasolio. Dal costo senza FV togliamo le ricariche domestiche, poi aggiungiamo il gasolio e sottraiamo le ricariche esterne.</div>}
 </>:<small>{!day&&v.before?"In questo periodo non avevi la Tesla.":"Nessun confronto disponibile per questo periodo."}</small>}
 {readings.length>1&&end.odometer_km>=start.odometer_km&&<small>Contachilometri · {fmt(end.odometer_km-start.odometer_km," km")} dal {energyDate(new Date(start.sample_timestamp)).slice(5).split("-").reverse().join("/")} al {energyDate(new Date(end.sample_timestamp)).slice(5).split("-").reverse().join("/")}. Dato separato dalla stima.</small>}
 {v.distance>0&&<details><summary>Come confrontiamo le auto?</summary>
 {v.price>0&&<>Gasolio {fmt(v.price," €/l")} · {fmt(v.litres," l/100 km")}. {v.fuelSource} </>}
 Dove mancano km registrati usiamo 15 kWh/100 km come nel foglio. I km equivalenti delle ricariche possono essere percorsi in altri giorni. Per la casa usiamo il costo mensile con FV o la media mobile, per lo storico i costi del Bilancio. Il risparmio auto include già il vantaggio del FV sulle ricariche e non va sommato direttamente al risparmio elettrico.</details>}
 <div className={s.load}><div className={s.line}><b>Jaecoo 7</b><b>{euro(v.jaecooCost)}</b></div>
 <small>{present(v.jaecoo)?fmt(v.jaecoo," kWh")+" alla presa · tariffa domestica con FV":"Letture della presa insufficienti per il periodo"}</small></div>
 </div>;
}
function Day({month,rates,sessions,vehicle,open}){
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
    const samples=await readEnergyDay(signal,date);current=fromSamples(date,samples);if(current)current.points=profile(samples);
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
 <Indicators item={summary([daily(day,rates(date.slice(0,7)))])} source={date===today?"Stima finora":"Stima giornaliera"}/>
 <Cars day v={vehicle(date,{jaecoo:m.jaecoo})} open={open}/>
 <Profile key={date} points={day.points}/>
 <div className={s.card}><h3>Energia della giornata</h3>
 <div className={s.grid}>{[["Prodotta",m.solar],["Consumata",m.home],["Acquistata",m.grid],["Venduta",m.export]].map(([l,x])=><div key={l}><small>{l}</small><b>{fmt(x," kWh")}</b></div>)}</div>
 <small>Include le letture disponibili e gli eventuali recuperi Solarman.</small></div>
 <div className={s.card}>
 <h3>Consumi e meteo</h3>
 <div className={s.weather}>Fontaniva · {date===today?"Previsione":"Media giornaliera"} · {fmt(w?.temp," °C")}<br/>Irraggiamento {fmt(w?.sun," kWh/m²")} · <a href="https://open-meteo.com/">Open-Meteo</a></div>
 {data.loading&&<small>Carico i confronti storici…</small>}
 {data.partial&&<small>Storico incompleto per il confronto.</small>}
 {[["netHome","Casa"],["heatPump","Pompa di calore"],["airConditioner","Climatizzatore"]].map(([field,label])=>{
  const ref=compare(day,rows,meteo,field),v=m[field];
  return <div className={s.load} key={field}>
   <div className={s.line}><b>{label}</b><b>{fmt(v," kWh")}</b></div>
   {present(v)&&m.home>0&&<div className={s.track}><i style={{width:Math.min(100,v/m.home*100)+"%"}}/></div>}
   {ref&&<small data-high={ref.high}>{ref.high?"Consumo elevato · ":""}{date===today?"Finora ":""}{fmt(Math.abs(v-ref.median)," kWh")} {v>=ref.median?"in più":"in meno"} rispetto al valore tipico di {fmt(ref.median," kWh")} su {ref.n} giorni interi.</small>}
  </div>;
 })}
 <small>Le barre indicano la quota sul consumo totale. Casa esclude clima e ricariche rilevate. Un trattino indica un dato mancante.</small>
 <details><summary>Quando segnaliamo un consumo elevato?</summary>Servono almeno 4 giorni simili negli ultimi 28, entro 3 °C e 2 kWh/m² di irraggiamento. La soglia è la mediana più il maggiore tra 25% della mediana, 1 kWh e tre deviazioni assolute mediane. Il confronto usa giornate intere e può risentire di misure mancanti.</details>
 </div>
 </>}
 </>;
}
function Periods({month,history,scope,vehicle,open,odometer}){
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
  const parts=months.map(k=>vehicle(k,history.find(r=>r.month===k)??{}));
  const cars=months.length===1?parts[0]:fleetTotals(parts);
  cars.before=months.at(-1)<="2025-12"&&!cars.distance;
  if(!cars.before)Object.assign(result,{tesla:cars.saving,diesel:cars.diesel,carCost:cars.cost,km:cars.distance});
  return {months,rows,result,cars,label:title(months),complete:rows.length===months.length&&months.at(-1)<energyDate().slice(0,7)};
 });
 const [a,b]=groups;
 const ok=a.complete&&b.complete&&a.label!==b.label;
 return <>
 <h3>{a.label}</h3>
 <Indicators item={a.result} source={!a.complete?'Periodo parziale':a.rows.some(r=>r.estimated)?'Stima':'Bolletta e GSE'}/>
 <Cars v={a.cars} open={open} readings={odometer.filter(x=>a.months.includes(energyDate(new Date(x.sample_timestamp)).slice(0,7)))}/>
 <div className={s.picker}><label>Confronta con <input type="month" value={other} max={energyDate().slice(0,7)} onChange={e=>e.target.value&&choose(e.target.value)}/></label>
 {scope==="season"&&<button type="button" onClick={()=>choose(key(y,m-7))}>6 mesi prima</button>}
 <button type="button" onClick={()=>choose(key(y-1,m-1))}>Anno prima</button></div>
 <div className={s.grid}>{groups.map((g,i)=><div key={i}><b>{g.label}</b><small>{g.rows.length}/{g.months.length} mesi con dati · {g.rows.filter(r=>!r.estimated&&present(r.saving)).length} con bolletta e GSE</small></div>)}</div>
 {ok&&present(a.result.saving)&&present(b.result.saving)?<article>Variazione del risparmio<b>{euro(a.result.saving-b.result.saving)}</b></article>:<small>Scarto disponibile per periodi diversi, conclusi e con tutti i mesi valorizzati. I totali parziali includono solo i mesi disponibili.</small>}
 {b.cars.before&&<div className={s.weather}>Nel periodo di confronto non avevi la Tesla. Il risparmio FV riguarda la sola elettricità. Il gasolio evitato va valutato a parte.</div>}
 {scope!=="month"&&<small>Copertura Tesla · {a.label} {a.cars.count}/{a.months.length} mesi · {b.label} {b.cars.count}/{b.months.length} mesi. I valori parziali riguardano solo i mesi disponibili.</small>}
 <div className={s.card}><h3>Confronto per periodo</h3>
 {metrics.map(([field,label,format=x=>fmt(x," kWh")])=>{
  const max=Math.max(...groups.map(g=>Math.abs(g.result[field]??0)),.01);
  return <div key={field} className={s.load}><b>{label}</b>{groups.map(({result:r,label:name},i)=><div key={i} className={s.row}><small>{name}</small><div className={s.track}>{present(r[field])&&r[field]>=0&&<i style={{width:r[field]/max*100+"%"}}/>}</div><span>{format(r[field])}</span></div>)}</div>;
 })}
 </div>
 <small>Il primo periodo segue il mese in alto. Inverno da dicembre a febbraio, estate da giugno ad agosto. Le tariffe del Bilancio integrano i documenti mancanti. Lo storico mensile include i recuperi già disponibili. Meteo dei periodi conclusi da <a href="https://open-meteo.com/">Open-Meteo</a>. Produzione parziale di dicembre 2026 esclusa dagli indicatori solari. La presenza di un mese non garantisce letture continue.</small>
 </>;
}
export default function Analysis(props){
 const [scope,set]=useState("day");
 const vehicle=(date,row)=>{
  const month=date.slice(0,7),params=props.rates(month);
  const recent=month===energyDate().slice(0,7)?props.fuel?.price:null;
  const price=params.diesel??(row.historicalDiesel>0?row.historicalDiesel:recent??dieselReference.price);
  const litres=params.dieselConsumption??6;
  const fuelSource=(present(params.diesel)?"Prezzo manuale.":row.historicalDiesel>0?"Prezzo storico.":recent?"Prezzo regionale.":"Prezzo di riferimento del "+dieselReference.date+".")+
    (!present(params.dieselConsumption)?" Consumo ipotizzato, modificabile in Parametri.":"");
  return {...mobility({row,price,litres,jaecoo:row.jaecoo,day:date.length===10,rate:props.tariff(month).rate,
    sessions:props.sessions.filter(x=>x.date.startsWith(date))}),fuelSource};
 };
 return <section className={s.box}>
 <div className={s.tabs}>{Object.entries({day:"Giorno",month:"Mese",season:"Stagione",year:"Anno"}).map(([v,l])=><button type="button" aria-pressed={scope===v} onClick={()=>set(v)} key={v}>{l}</button>)}</div>
 {scope==="day"?<Day key={props.month} vehicle={vehicle} {...props}/>:<Periods key={scope+props.month} vehicle={vehicle} {...props} scope={scope}/>}
 </section>;
}
