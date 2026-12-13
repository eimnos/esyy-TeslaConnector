"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import EnergyNav from "../energy-nav";
import {diagnosticRows,useEnergyCloud} from "../use-energy-cloud";
import s from "./diagnostics.module.css";

const metrics={
  afore_v:["Afore","V","#138161"],shelly_v:["Shelly · presa Jaecoo","V","#416cbc"],
  grid_hz:["Frequenza","Hz","#8a5888"],grid_import_w:["Prelievo","kW","#bf6430"],
  load_power_w:["Casa","kW","#236a75"],pv_power_w:["Fotovoltaico","kW","#a77710"],
  battery_power_w:["Batteria","kW","#715eac"], grid_export_w:["Immissione","kW","#428044"]
};
for(const [prefix,title,color] of [["heat_pump","Pompa di calore","#ac5a20"],["air_conditioner","Climatizzatore","#2467ae"]]){
  for(const [suffix,caption,unit] of [["power_w","Potenza","kW"],["a","Corrente","A"],["v","Tensione","V"],["va","Potenza apparente","VA"],["pf","Fattore di potenza",""],["hz","Frequenza","Hz"],["total_wh","Energia cumulata","Wh"],["returned_wh","Energia restituita","Wh"]]){
    metrics[prefix+"_"+suffix]=[title+" · "+caption,unit,color];
  }
}
metrics.climate_power_w=["Clima · totale","kW","#217469"];
metrics.climate_temperature_c=["Pro EM · temperatura","°C","#a9492c"];
metrics.climate_rssi=["Pro EM · segnale Wi-Fi","dBm","#206078"];
metrics.climate_uptime=["Pro EM · tempo di attività","s","#206078"];
const labels={climateMeter:"Misure clima assenti",gap:"Interruzione campioni",meter:"Tensione Shelly assente",inverter:"Misura rete Afore assente",
  battery:"SOC assente",voltage:"Tensione fuori fascia",frequency:"Frequenza fuori fascia",import:"Prelievo oltre 6 kW"};
const fmt=new Intl.DateTimeFormat("it-IT",{timeZone:"Europe/Rome",hour:"2-digit",minute:"2-digit",second:"2-digit"});
const day=new Intl.DateTimeFormat("it-IT",{timeZone:"Europe/Rome",dateStyle:"short"});
const time=r=>Date.parse(r.sample_timestamp);
const value=(k,v)=>Number.isFinite(v)?(v/(metrics[k][1]==="kW"?1000:1)).toLocaleString("it-IT",{maximumFractionDigits:3})+" "+metrics[k][1]:"—";
function name(code){
  const k=code.replace(/_end$/,"");
  return (code.endsWith("_end")?"Rientro · ":"")+(labels[k]??("Variazione · "+(metrics[k]?.[0]??k)));
}

function Trend({rows,keys}){
  const values=rows.flatMap(r=>keys.map(k=>r.m?.[k])).filter(Number.isFinite);
  const [stamp,setStamp]=useState(null);
  if(!values.length)return <p>In attesa delle misure</p>;
  const lo=Math.min(...values), hi=Math.max(...values);
  const start=time(rows[0]),end=time(rows.at(-1));
  const x=r=>6+328*(time(r)-start)/Math.max(1,end-start);
  const y=v=>hi===lo?55:99-88*(v-lo)/(hi-lo);
  const index=Math.max(0,stamp===null?rows.length-1:rows.findIndex(r=>time(r)>=stamp));
  const selected=rows[index];
  return <>
    <div className={s.line}><small>{value(keys[0],hi)}</small><b>{fmt.format(time(selected))}</b></div>
    <svg viewBox="0 0 340 110" width="100%" role="img" aria-label="Andamento delle misure">
      {[11,55,99].map(y=><path key={y} d={"M6 "+y+"h328"} stroke="#d6e4da"/>)}
      <path d={"M"+x(selected)+" 0v110"} stroke="#84968e" strokeDasharray="3 3"/>
      {keys.map(k=><g key={k} stroke={metrics[k][2]}>
        <path fill="none" strokeWidth="2" d={rows.map((r,i)=>Number.isFinite(r.m?.[k])?
          ((i&&Number.isFinite(rows[i-1].m?.[k])&&time(r)-time(rows[i-1])<25000?"L":"M")+x(r)+" "+y(r.m[k])):"").join(" ")}/>
        {Number.isFinite(selected.m?.[k])&&<circle cx={x(selected)} cy={y(selected.m[k])} r="3" fill={metrics[k][2]}/>}
      </g>)}
    </svg>
    <div className={s.line}><small>{value(keys[0],lo)}</small><small>{fmt.format(start)} – {fmt.format(end)}</small></div>
    <input aria-label="Esplora le misure" type="range" min="0" max={rows.length-1} value={index}
      onChange={e=>setStamp(+e.target.value===rows.length-1?null:time(rows[+e.target.value]))}/>
    {keys.map(k=>{
      const v=rows.map(r=>r.m?.[k]).filter(Number.isFinite);
      return <div key={k} className={s.stat}>
        <div className={s.line} style={{color:metrics[k][2]}}><b>{metrics[k][0]}</b><b>{value(k,selected.m?.[k])}</b></div>
        {!!v.length&&<small>Min {value(k,Math.min(...v))} · Media {value(k,v.reduce((a,b)=>a+b)/v.length)} · Max {value(k,Math.max(...v))}</small>}
      </div>;
    })}
  </>;
}

function Event({event:e}){
  return <details className={s.event}>
    <summary><small>{day.format(time(e))} · {fmt.format(time(e))} {e.probe?"· Prova manuale":""}</small>
      <strong>{e.events.map(name).join(" · ")}</strong></summary>
    <p>Prima → dopo · {e.seconds??"—"} s</p>
    {Object.keys(metrics).filter(k=>e.before[k]!=null||e.after[k]!=null).map(k=><div className={s.line} key={k}>
      <span>{metrics[k][0]}</span><b>{value(k,e.before[k])} → {value(k,e.after[k])}</b></div>)}
  </details>;
}

function Monitor(){
  const [data,setData]=useState(null),[error,setError]=useState(false);
  const [metric,setMetric]=useState("afore_v"),[filter,setFilter]=useState(""),[count,setCount]=useState(90);
  const [older,setOlder]=useState([]),[loading,setLoading]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    let timer,first=true;
    async function refresh(){
      try{
        const [samples,events]=await Promise.all([diagnosticRows(false,controller.signal,null,first?count:6),
          diagnosticRows(true,controller.signal,null,30)]);
        if(controller.signal.aborted)return;
        setData(old=>{
          const all=new Map([...(old?.rows||[]),...samples].map(r=>[time(r),r]));
          return {events,rows:[...all.values()].sort((a,b)=>time(a)-time(b)).slice(-count)};
        });
        first=false;
        setError(false);
      }catch{if(!controller.signal.aborted)setError(true);}
      if(!controller.signal.aborted)timer=setTimeout(refresh,10000);
    }
    refresh();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[count]);
  const last=data?.rows.at(-1);
  const events=[...new Map([...(data?.events||[]),...older].map(e=>[time(e),e])).values()];
  const matches=events.filter(e=>e.events.some(k=>!filter||k.replace(/_end$/,"")===filter));
  const stale=!last||Date.now()-time(last)>35000;
  return <>
    <header><small>ESYY ENERGY · FONTANIVA</small><h1>Diagnostica</h1>
      <strong>{error?"Aggiornamento non riuscito":!data?"Connessione…":stale?"Dati non aggiornati":last.alerts?.length?last.alerts.map(name).join(" · "):"Acquisizione attiva"}</strong>
      {last&&<p>{day.format(time(last))} · {fmt.format(time(last))} · ogni 10 s</p>}
    </header>
    {last&&<section>
      <div className={s.line}><h2>Misure</h2>
        <select aria-label="Campioni" value={count} onChange={e=>setCount(+e.target.value)}>
          {[90,360,720].map(n=><option key={n} value={n}>{n} letture · ≈ {n/6} min</option>)}</select></div>
      <select aria-label="Misura" value={metric} onChange={e=>setMetric(e.target.value)}>
        <option value="afore_v">Tensione · Afore e Shelly</option>
        {Object.keys(metrics).slice(2).map(k=><option key={k} value={k}>{metrics[k][0]}</option>)}
      </select>
      <Trend key={metric} rows={data.rows} keys={metric==="afore_v"?["afore_v","shelly_v"]:[metric]}/>
    </section>}
    <section><h2>Registro eventi</h2>
      <select aria-label="Tipo di evento" value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="">Tutti gli eventi</option>
        {[...new Set(events.flatMap(e=>e.events.map(k=>k.replace(/_end$/,""))))].map(k=><option key={k} value={k}>{name(k)}</option>)}
      </select>
      {data&&!matches.length&&<p>Nessun evento tra quelli caricati.</p>}
      {matches.map(e=><Event key={time(e)} event={e}/>)}
      {events.length>=30&&<button disabled={loading} onClick={async()=>{
        setLoading(true);
        try{const rows=await diagnosticRows(true,undefined,events.at(-1).sample_timestamp,30);
          if(rows.length)setOlder([...older,...rows]);else window.alert("Fine del registro.");
        }catch{setError(true);}finally{setLoading(false);}
      }}>Carica precedenti</button>}
    </section>
    <section><details><summary>Come leggere le segnalazioni</summary>
      <p>Confronto tra campioni consecutivi entro 25 s. Segnaliamo salti da 4 V, 0,2 Hz, 1,5 kW per la casa e 2 kW per batteria e FV.</p>
      <p>Registriamo anche ingresso e rientro oltre 6 kW di prelievo, fuori dalle fasce 207–253 V e 49,5–50,5 Hz, misure mancanti e interruzioni oltre 25 s alla ripresa.</p>
      <p>Soglie indicative. Le letture non sono simultanee. Lo Shelly misura sulla presa Jaecoo. I transitori brevi possono sfuggire. Il registro non identifica da solo la causa e non certifica la qualità della rete.</p>
    </details></section>
  </>;
}

export default function Diagnostics(){
  const cloud=useEnergyCloud();
  return <main className={s.page} data-energy-shell lang="it">
    {cloud.session&&["ready","empty"].includes(cloud.reading?.state)?<Monitor key={cloud.session.user.id}/>:<Link href="/energy">Accedi da Energia</Link>}
    <EnergyNav current="diagnostics"/>
  </main>;
}
