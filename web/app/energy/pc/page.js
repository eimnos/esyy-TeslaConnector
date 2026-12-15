"use client";
import {useMemo,useState,useEffect} from "react";
import Link from "next/link";
import EnergyNav from "../energy-nav";
import {useEnergyCloud} from "../use-energy-cloud";
import {usePc} from "./status";
import {time,fmt,date,span,online,events,stats,heat,limitKey} from "./model.mjs";
import Alerts from "./alerts";
import s from "./pc.module.css";

const groups=[
 ["Temperature","°C",[["cpu_c","CPU","#19775d"],["gfx_c","GPU","#386eb0"],["soc_c","SoC","#bb612c"]]],
 ["Utilizzo","%",[["cpu_pct","CPU","#19775d"],["ram_pct","RAM","#386eb0"]]],
 ["Disco","GiB",[["disk_free_mb","Spazio libero","#19775d"]]]
];
const measure=(r,k)=>k==="disk_free_mb"&&Number.isFinite(r?.[k])?r[k]/1024:r?.[k];

function Chart({rows,limit,now,days,log}){
 const [group,select]=useState(0),[cursor,point]=useState(null);
 const [,unit,keys]=groups[group];
 const start=Math.max(now-days*86400000,time(rows[0])),duration=Math.max(60000,now-start);
 const x=t=>8+(t-start)/duration*324;
 const series=useMemo(()=>keys.map(([key,label,color])=>{
   const bins=new Map();
   for(const r of rows){
     const n=measure(r,key);
     if(!Number.isFinite(n))continue;
     const i=Math.floor((time(r)-start)/duration*320);
     const bin=bins.get(i);
     if(!bin)bins.set(i,{lo:r,hi:r,first:r,last:r});
     else{if(n<measure(bin.lo,key))bin.lo=r;if(n>measure(bin.hi,key))bin.hi=r;bin.last=r;}
   }
   const data=[...bins.values()].flatMap(b=>[...new Set([b.first,b.lo,b.hi,b.last])].sort((a,b)=>time(a)-time(b)));
   return {key,label,color,data};
 }),[rows,keys,start,duration]);
 const all=series.flatMap(({key,data})=>data.map(r=>measure(r,key)));
 if(!rows.length)return <p>Nessun campione nel periodo.</p>;
 const low=group===1?0:Math.floor(Math.min(...all,group===0?limit:Infinity)-1);
 const high=group===1?100:Math.ceil(Math.max(...all,group===0?limit:-Infinity)+1);
 const y=n=>126-(n-low)*116/(high-low);
 const t=cursor??time(rows.at(-1));
 const selected=rows.reduce((best,r)=>Math.abs(time(r)-t)<Math.abs(time(best)-t)?r:best,rows[0]);
 function seek(e){
  const box=e.currentTarget.getBoundingClientRect();
  point(start+duration*Math.max(0,Math.min(1,((e.clientX-box.left)/box.width*340-8)/324)));
 }
 return <>
 <div className={s.switch}>{groups.map(([label],i)=><button key={i} aria-pressed={i===group} onClick={()=>select(i)}>{label}</button>)}</div>
 {all.length?<><div className={s.line}><small>{fmt(high)} {unit}</small><b>{date(time(selected))}</b></div>
 <svg className={s.chart} viewBox="0 0 340 134" role="img" aria-label={"Storico "+groups[group][0]} onPointerDown={seek} onPointerMove={e=>{if(e.buttons)seek(e);}}>
 {[10,39,68,97,126].map(n=><path key={n} d={"M8 "+n+"h324"} stroke="#dbe6df"/>)}
 {log.map((e,i)=>e.end?<rect key={i} x={x(e.t)} width={Math.max(1,x(e.end)-x(e.t))} height="130" fill="#c56c381f"/>:e.label==="Avvio rilevato"?<path key={i} d={"M"+x(e.t)+" 0v130"} stroke="#b65f35" strokeDasharray="3 4"/>:null)}
 {!group&&<path d={"M8 "+y(limit)+"h324"} stroke="#b44236" strokeDasharray="5 4"/>}
 {series.map(({key,color,data})=><g key={key} stroke={color}>
 <path fill="none" strokeWidth="1.8" strokeLinejoin="round" d={data.map((r,i)=>(!i||time(r)-time(data[i-1])>Math.max(180000,duration/320+125000)?"M":"L")+x(time(r))+" "+y(measure(r,key))).join(" ")}/>
 {Number.isFinite(measure(selected,key))&&<circle cx={x(time(selected))} cy={y(measure(selected,key))} r="3" fill={color}/>}</g>)}
 <path d={"M"+x(time(selected))+" 0v130"} stroke="#30483f" opacity=".45"/></svg>
 <div className={s.line}><small>{fmt(low)} {unit}</small><small>{date(start)} – {date(now)}</small></div>
 <div className={s.legend}>{series.map(({key,label,color})=><b style={{color}} key={key}>{label} {fmt(measure(selected,key))} {unit}</b>)}</div>
 <small>Scorri sul grafico · Fasce arancio per i buchi, tratteggi verticali per gli avvii.</small></>:<p>Nessuna misura disponibile.</p>}
 </>;
}

function Detail(){
 const [days,range]=useState(1),[limit,setLimit]=useState(80),[count,expand]=useState(6);
 const {rows,now,latest:r,error}=usePc(days);
 useEffect(()=>{setLimit(Number(localStorage.getItem(limitKey))||80);},[]);
 const log=useMemo(()=>events(rows),[rows]);
 const ok=online(r,now), hot=heat(r,limit);
 const last=r?date(time(r)):"—";
 const gap=now-time(r)>180000;
 const [min,avg,max]=["Min","Media","Max"];
 return <>
 <header className={s.hero}><div className={s.line}><Link href="/energy">‹ Energia</Link><span>{error?"Verifica non riuscita":!r?"In attesa":ok?"● Online":"● Offline presunto"}</span></div>
 <h1>ESYY-PC</h1><div className={s.line}><span>Ultimo dato · {last}</span><b>{span(r?.uptime_s)} di attività</b></div>
 <div className={s.services}>{["energy","flow"].map(k=><span key={k}>{k==="flow"?"Flow":"Energy"} · {!ok||error||r[k]==null?"ignoto":r[k]?"online":"offline"}</span>)}</div>
 {gap&&<p>Segnale assente da {span((now-time(r))/1000)}. Possibili cause includono PC fermo, monitor o rete. Valori riferiti all’ultima lettura.</p>}
 {hot&&<p className={s.warning}>Temperatura sopra soglia · {limit} °C</p>}</header>
 <section><div className={s.grid}>{groups[0][2].map(([k,label])=><div key={k} data-hot={r?.[k]>=limit}><small>{label}</small><strong>{fmt(r?.[k])}°</strong></div>)}</div>
 {groups[1][2].map(([k,label,color])=><div className={s.meter} key={k}><div className={s.line}>{label}<b>{fmt(r?.[k])}%</b></div><div><i style={{width:Math.min(100,r?.[k]||0)+"%",background:color}}/></div></div>)}
 <div className={s.line}>Disco libero<b>{fmt(measure(r,"disk_free_mb"))} GiB</b></div></section>
 <div className={s.switch}>{[[1,"24 ore"],[7,"7 giorni"],[30,"30 giorni"]].map(([n,label])=><button key={n} aria-pressed={days===n} onClick={()=>range(n)}>{label}</button>)}</div>
 <section><h2>Andamento</h2>{!now?<p>Caricamento…</p>:<Chart key={days} rows={rows} now={now} days={days} log={log} limit={limit}/>}</section>
 <section><h2>Temperature · °C</h2><table><thead><tr>{["Sensore",min,avg,max].map(l=><th key={l}>{l}</th>)}</tr></thead><tbody>
 {groups[0][2].map(([k,label])=><tr key={k}><th>{label}</th>{stats(rows,k).map((v,i)=><td key={i} data-hot={v!=null&&v>=limit}>{fmt(v)}</td>)}</tr>)}</tbody></table>
 <small>{rows.length} campioni · {rows.filter(x=>heat(x,limit)).length} sopra soglia. Medie sulle sole letture disponibili.</small></section>
 <section><h2>Interruzioni e riavvii</h2>
 {gap&&<p>Segnale assente dall’ultima lettura del {last}</p>}
 {!log.length&&!gap&&<p>Nessun evento tra i campioni disponibili.</p>}
 {log.slice(0,count).map((e,i)=><div className={s.event} key={i}><small>{date(e.t)}{e.end?" – "+date(e.end):""}</small><div className={s.line}><b>{e.label}</b>{e.info}</div></div>)}
 {count<log.length&&<button onClick={()=>expand(count+10)}>Mostra altri eventi</button>}
 <small>Gli avvii sono stimati dal tempo di attività. Il monitor rileva l’ultimo campione Energy e il segnale di Flow. Dopo 3 minuti senza dati lo stato del PC è incerto.</small></section>
 <Alerts limit={limit} setLimit={setLimit}/>
 </>;
}
export default function PcPage(){
 const cloud=useEnergyCloud();
 return <main className={s.page} data-energy-shell lang="it">
 {cloud.session&&["ready","empty"].includes(cloud.reading?.state)?<Detail key={cloud.session.user.id}/>:<Link href="/energy">Accedi da Energia</Link>}
 <EnergyNav current="pc"/></main>;
}
