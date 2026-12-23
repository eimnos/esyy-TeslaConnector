import {useEffect,useState} from "react";
import {readEmsChanges} from "../use-energy-cloud";
import Alerts from "../pc/alerts";
import s from "./diagnostics.module.css";

const stamp=new Intl.DateTimeFormat("it-IT",{dateStyle:"short",timeStyle:"medium",timeZone:"Europe/Rome"});
const labels={206:"Opzioni avanzate",207:"Programmazioni",2500:"Modalità",2504:"Potenza carica AC",2505:"SOC massimo carica AC",2506:"SOC minimo scarica forzata",2507:"Potenza carica forzata",2508:"Parametro da verificare",2548:"SOC massimo carica forzata"};
function name(k){
 if(k>=2509&&k<=2540)return ["Carica AC","Carica forzata","Scarica forzata","Blocco scarica"][Math.floor((k-2509)/8)]+" "+(1+Math.floor((k-2509)%8/2))+(k%2?" · inizio":" · fine");
 return labels[k]??"Registro";
}
function format(k,v){
 if(k>=2509&&k<=2540)return [v>>8,v&255].map(n=>String(n).padStart(2,"0")).join(":");
 if([2504,2505,2506,2507,2548].includes(+k))return v/10+"%";
 return v;
}
export default function EmsLog(){
 const [items,set]=useState(null),[error,fail]=useState(false);
 useEffect(()=>{
  const controller=new AbortController();
  async function load(){
   try{
    const rows=await readEmsChanges(controller.signal);
    if(!controller.signal.aborted){set(rows);fail(false)}
   }catch{if(!controller.signal.aborted)fail(true)}
  }
  load();const timer=setInterval(load,90000);
  return ()=>{clearInterval(timer);controller.abort()};
 },[]);
 return <section><h2>Modifiche inverter</h2>
 <p>Ultime variazioni EMS rilevate tra due letture. Un cambio senza comando ESYY verificato può dipendere anche dal firmware o da un intervento locale.</p>
 {error&&<p role="alert">Registro non aggiornato.</p>}
 {items===null&&!error&&<p>Caricamento…</p>}
 {items?.length===0&&<p>Nessuna variazione registrata.</p>}
 {items?.map(({sample_timestamp:t,sample:r})=><details className={s.event} key={t}>
 <summary>{stamp.format(new Date(t))}<strong>{r.verified?"Comando ESYY verificato":"Origine non confermata"}</strong>
 <small>{Object.keys(r.changes).length} registri · lettura precedente {stamp.format(new Date(r.previous))}</small></summary>
 {Object.entries(r.changes).map(([k,[a,b]])=><p key={k}>{name(k)} ({k}) <b>{format(k,a)} → {format(k,b)}</b></p>)}
 {r.changes[206]&&((r.changes[206][0]^r.changes[206][1])&4)!==0&&<p>Bit 18 modificato. Funzione da confermare sul firmware.</p>}
 {r.changes[207]&&((r.changes[207][0]^r.changes[207][1])&16)!==0&&<p>Carica AC da rete · {r.changes[207][1]&16?"abilitata":"disabilitata"} secondo la mappa EMS.</p>}
 </details>)}
 <Alerts ems/>
 </section>;
}
