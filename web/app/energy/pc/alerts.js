"use client";
import {useEffect,useState} from "react";
import {savePcAlert,useEnergyCloud} from "../use-energy-cloud";
import {limitKey} from "./model.mjs";
import s from "./pc.module.css";
const seal="MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEA47tcptrRLELYWG5zoDwjjvw/fKYxi9p4Q6BrlqMoQFjqo0uF3AowkSby2TzOii/Tax1mWkHl0b3sb1clUq4+p+AdZAIjb5J13d8vpSax23p0p3+QIdlkKe9g85p7MYsbRRkQnGHCcbubbuc8hq19GfMkdC6nsdBZ7+PsyXZ9cp7de6A/4hlCv20FnvVPaahNVGaPpptAA+mtFgVyPwgTa6crYUTK0tbr0uPedwKyIXL+HE50X9IAfRhwi5V+o3H2A9ZgqCGu4O6RKI47vv6SPgQcoRsJlrzquj4sjqNUBqoivRhaBO62FMMXLx9VPvTqe7vqKn8rVaBZ35YaAlNQ5EJxKWmcWjRAsNgKhQY32OaGFh8GYbhSO7rfxQSTysCONp6uLGwFP8WXpGtfRghFyzxpFkpKJjzlDA/6Tf/6wFvxsDa4G3TvpA8MTxRHmat4a6zfosFm732XcGaNq+BpsluG5HLIF1hgGcwH/EM06+LwaTlzJOCjq8SlASiTvQ9Uz4M9MIKYilTaBF7nTHoh3GF2AZ+YUVUSoe3/3NopZJ6KELqflhIUs/1rYbQ0kzTbJhttTUbjw/VpS826MZJgE/PhGw5peIJoIUx0DqCgktXiLCChVsNUwm6uFI7DPpDv/OfvKF8O6hFDdNk73ZzHDf1iO0DSIFzRJDmKmJHwJDkCAwEAAQ==";
const appKey="BCPzwAeB5iVtu76zNgB-fIs4MlLX9Ppf2WJT0w6ofoi95MM0DmHOA3p4tt1F6djGaxgt0nY41wRiWEEO55OlXM8";
const bytes=s=>Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")),x=>x.charCodeAt(0));
export default function Alerts({limit,setLimit,ems=false}){
 const {session}=useEnergyCloud();
 const [enabled,setEnabled]=useState(!!session.user.user_metadata[ems?"ems_alert":"pc_alert"]);
 const [owner,allow]=useState(false),[busy,wait]=useState(false),[note,message]=useState("");
 const [pending,setPending]=useState(limit);
 useEffect(()=>setPending(limit),[limit]);
 useEffect(()=>{crypto.subtle?.digest("SHA-256",new TextEncoder().encode(session.user.id)).then(d=>allow(Array.from(new Uint8Array(d),n=>n.toString(16).padStart(2,"0")).join("").startsWith("6b6f786b8aec5194")));},[session.user.id]);
 async function save(push){
  wait(true);message("");
  try{
   if(push){
    if(!("serviceWorker" in navigator)||!("PushManager" in window)||!("Notification" in window))throw Error("pwa");
    if(await Notification.requestPermission()!=="granted")throw Error("permission");
    const reg=await navigator.serviceWorker.register(ems?"/ems-push.js":"/pc-push.js",{scope:ems?"/energy/diagnostica":"/energy/pc"});
    if(!reg.active)await navigator.serviceWorker.ready;
    const sub=await reg.pushManager.getSubscription()||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes(appKey)});
    if(!["web.push.apple.com","fcm.googleapis.com","updates.push.services.mozilla.com"].includes(new URL(sub.endpoint).hostname))throw Error("unsupported");
    const publicKey=await crypto.subtle.importKey("spki",bytes(seal),{name:"RSA-OAEP",hash:"SHA-256"},false,["encrypt"]);
    const data=new TextEncoder().encode(JSON.stringify({sub:{endpoint:sub.endpoint,keys:sub.toJSON().keys},limit:pending}));
    const encrypted=await crypto.subtle.encrypt({name:"RSA-OAEP"},publicKey,data);
    await savePcAlert(btoa(String.fromCharCode(...new Uint8Array(encrypted))),ems);
   }else if(enabled)await savePcAlert(null,ems);
   setEnabled(push);
   if(ems){message(push?"Avvisi EMS attivi su questo dispositivo.":"Avvisi EMS disattivati.");return}
   localStorage.setItem(limitKey,String(pending));setLimit(pending);
   message(push?"Avvisi attivi su questo dispositivo.":"Soglia salvata su questo dispositivo.");
  }catch(e){message(({pwa:"Su iPhone aggiungi la pagina alla schermata Home e aprila da lì.",permission:"Consenti le notifiche nelle impostazioni.",unsupported:"Servizio push non supportato."})[e.message]||"Salvataggio non riuscito. Riprova.");}
  finally{wait(false);}
 }
 if(ems)return owner?<div>
  <p>Avviso sul telefono per variazioni senza comando verificato · {enabled?"attivo":"disattivato"}. Un telefono per account. Richiede ESYY-PC e connessione.</p>
  <button type="button" disabled={busy} onClick={()=>save(true)}>{enabled?"Aggiorna push EMS qui":"Attiva avvisi EMS"}</button>
  {enabled&&<button type="button" disabled={busy} onClick={()=>save(false)}>Disattiva avvisi EMS</button>}
  <p role="status">{note}</p></div>:null;
 return <section><h2>Avvisi termici</h2>
 <label className={s.line}>Soglia per i tre sensori <strong>{pending} °C</strong></label>
 <input aria-label="Temperatura di avviso" type="range" min="50" max="100" step="1" value={pending} onChange={e=>setPending(+e.target.value)}/>
 <small>Soglia indicativa personalizzabile. Evidenza sul grafico e nella home di questo dispositivo.</small>
 {owner&&<p>Push {enabled?"abilitato per l’account":"disattivato"} · Un solo telefono alla volta. Un avviso per episodio, riattivato dopo il rientro di oltre 3 °C. Richiede PC attivo e connesso.</p>}
 <div className={s.legend}>{owner&&<button disabled={busy} onClick={()=>save(true)}>{enabled?"Aggiorna push qui":"Attiva push qui"}</button>}
 <button disabled={busy} onClick={()=>save(false)}>{enabled?"Disattiva push":"Salva soglia"}</button></div>
 <p role="status">{note}</p></section>;
}
