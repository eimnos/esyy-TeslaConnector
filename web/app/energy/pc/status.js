"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {readPc} from "../use-energy-cloud";
import {time,normalize,online,heat,limitKey} from "./model.mjs";
import s from "./pc.module.css";
export function usePc(days){
 const [state,set]=useState({rows:[],now:0});
 useEffect(()=>{
  let full=true,busy=false;
  const controller=new AbortController();
  async function refresh(){
   if(busy||document.hidden)return;
   busy=true;
   try{
    const fetchDays=full?days:0;
    const records=await readPc(fetchDays,controller.signal);
    if(controller.signal.aborted)return;
    const now=Date.now(),incoming=normalize(records);
    set(prev=>{
      const list=fetchDays||!days?incoming:[...prev.rows,...incoming.filter(r=>time(r)>time(prev.rows.at(-1))||!prev.rows.length)];
      return {now,rows:days?list.filter(r=>time(r)>now-days*86400000):list,latest:incoming.at(-1)||prev.latest};
    });
    full=false;
   }catch{if(!controller.signal.aborted)set(prev=>({...prev,error:true,now:Date.now()}));}
   finally{busy=false;}
  }
  function resume(){if(!document.hidden){full=true;refresh();}}
  refresh();
  const timer=setInterval(refresh,30000);
  document.addEventListener("visibilitychange",resume);
  return ()=>{controller.abort();clearInterval(timer);document.removeEventListener("visibilitychange",resume);};
 },[days]);
 return state;
}
export function PcBadge(){
 const {latest:r,now,error}=usePc(0);
 const [limit,set]=useState(80);
 useEffect(()=>{set(Number(localStorage.getItem(limitKey))||80);},[]);
 const ok=online(r,now);
 const warn=ok&&(heat(r,limit)||!r.energy||!r.flow);
 return <Link className={s.badge} href="/energy/pc" aria-label="Monitor ESYY-PC" data-state={error||!r?"wait":ok?warn?"warn":"ok":"off"}>
 <i/> PC {error?"?":!r?"…":!ok?"offline":Number.isFinite(r.cpu_c)?r.cpu_c+"°":"online"}</Link>;
}
