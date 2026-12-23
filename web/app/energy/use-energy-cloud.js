"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { preload } from "react-dom";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_ENERGY_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_ENERGY_SUPABASE_KEY;
const client = url && key ? createClient(url, key, {
  auth: { flowType: "pkce", storageKey: "esyy-energy-auth" }
}) : null;
const siteId = "esyy-home";

export async function readEmsPanel() {
  const [snapshot, requests] = await Promise.all([
    client.from("afore_telemetry_samples").select("sample").eq("site_id", siteId)
      .eq("source", "afore_ems_panel").order("sample_timestamp", { ascending: false }).limit(1).single(),
    client.from("energy_ems_requests").select("created_at,enabled,status,snapshot,setting")
      .order("created_at", { ascending: false }).limit(5),
  ]);
  if (snapshot.error || requests.error) throw new Error("Lettura EMS non disponibile");
  return { snapshot: snapshot.data.sample, requests: requests.data };
}

export async function submitEmsChange(snapshot, setting) {
  const { error } = await client.from("energy_ems_requests").insert({ snapshot, setting });
  if (error) throw new Error("Richiesta non confermata. Controlla lo storico e aggiorna la lettura.");
}

export async function readLedgerSeed() {
  if (!client) return null;
  const {data,error} = await client.from("afore_telemetry_samples").select("sample")
    .eq("site_id",siteId).eq("source","energy_ledger_seed")
    .order("sample_timestamp",{ascending:false}).limit(1).maybeSingle();
  if (error) throw error;
  return data?.sample ?? null;
}

const EnergyContext = createContext(null);

export function EnergyProvider({ children }) {
  const path = usePathname();
  if (path === "/energy") preload("/energy-home-portrait.webp", { as: "image", fetchPriority: "high" });
  if (path !== "/ems" && path !== "/energy" && !path?.startsWith("/energy/")) return children;
  return <ConnectedEnergy live={path === "/energy"}>{children}</ConnectedEnergy>;
}

export function useEnergyCloud() {
  return useContext(EnergyContext);
}

function ConnectedEnergy({ children, live }) {
  const [session, setSession] = useState(null);
  const [ready, setReady] = useState(!client);
  const [reading, setReading] = useState(null);
  const [teslaReading, setTeslaReading] = useState(null);
  const [authError, setAuthError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!client) return;
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setReady(true);
    });
    return () => subscription.unsubscribe();
  }, []);

  const userId = session?.user?.id;
  useEffect(() => {
    if (!userId) return;
    let active = true;
    let inFlight = false;
    let teslaInFlight = false;
    let lastTeslaRead = 0;
    let lastTeslaTimestamp;
    let lastConfirmedTesla;
    let accessUntil = 0;
    const controller = new AbortController();

    function teslaSamples() {
      return client.from("afore_telemetry_samples").select("sample")
        .eq("site_id", siteId).eq("source", "tesla_home")
        .order("sample_timestamp", { ascending: false });
    }

    async function refreshTesla() {
      if (teslaInFlight || Date.now() - lastTeslaRead < 15000) return;
      teslaInFlight = true;
      lastTeslaRead = Date.now();
      try {
        const result = await teslaSamples().limit(1).maybeSingle();
        if (result.error) throw result.error;
        const latest = result.data?.sample;
        if (!latest || latest.sample_timestamp === lastTeslaTimestamp) return;
        const confirmed = latest.home_connected === true ||
          ["disconnected", "away"].includes(latest.connection_state);
        if (confirmed) {
          lastConfirmedTesla = latest;
        } else if (lastConfirmedTesla === undefined) {
          const previous = await teslaSamples()
            .or("sample->>home_connected.eq.true,sample->>connection_state.in.(disconnected,away)")
            .limit(1).maybeSingle();
          if (previous.error) throw previous.error;
          lastConfirmedTesla = previous.data?.sample ?? null;
        }
        lastTeslaTimestamp = latest.sample_timestamp;
        if (active) setTeslaReading({ userId, sample: confirmed ? latest
          : lastConfirmedTesla && { ...lastConfirmedTesla, last_known: true } });
      } catch {
        if (active) setTeslaReading({ userId, sample: lastConfirmedTesla
          ? { ...lastConfirmedTesla, last_known: true } : null });
        lastTeslaTimestamp = undefined;
      } finally {
        teslaInFlight = false;
      }
    }
    async function refresh() {
      if (!active || inFlight || document.visibilityState === "hidden") return;
      inFlight = true;
      try {
        if (Date.now() >= accessUntil) {
          const access = await client.from("afore_site_readers").select("site_id")
            .eq("site_id", siteId).abortSignal(controller.signal).maybeSingle();
          if (!active) return;
          if (access.error || !access.data) {
            setReading({ userId, state: access.error ? "error" : "denied" });
            setTeslaReading(null);
            return;
          }
          accessUntil = Date.now() + 30000;
          setReading(previous => previous?.userId === userId && previous.state === "ready"
            ? previous : { userId, state: "empty" });
        }
        if (!live) return;
        void refreshTesla();
        const result = await client.from("afore_telemetry_samples")
          .select("sample,sample_timestamp").eq("site_id", siteId).eq("source", "afore_solarman_v5")
          .order("sample_timestamp", { ascending: false }).limit(4).abortSignal(controller.signal);
        if (!active) return;
        if (result.error) {
          accessUntil = 0;
          setReading({ userId, state: "error" });
        } else if (result.data.length) {
          const { sample, sample_timestamp } = result.data[0];
          const lastJaecoo = result.data.slice(1).find(row =>
            Number.isFinite(row.sample?.measurements?.jaecoo_power_w));
          setReading({ userId, state: "ready", sample: { ...sample, sample_timestamp }, lastJaecoo });
        } else {
          setReading({ userId, state: "empty" });
        }
      } catch {
        accessUntil = 0;
        if (active) setReading({ userId, state: "error" });
      } finally {
        inFlight = false;
      }
    }
    refresh();
    const timer = setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [userId, live]);

  useEffect(() => {
    const remaining = Date.parse(teslaReading?.sample?.valid_until) - Date.now();
    if (teslaReading?.sample?.last_known || !(remaining > 0) || remaining > 2_147_483_647) return;
    const timer = setTimeout(() => {
      setTeslaReading(current => current === teslaReading
        ? { ...current, sample: { ...current.sample, last_known: true } } : current);
    }, remaining);
    return () => clearTimeout(timer);
  }, [teslaReading]);

  async function changeSession(signIn) {
    setPending(true);
    setAuthError("");
    try {
      const result = signIn
        ? await client.auth.signInWithOAuth({
            provider: "google",
            options: { redirectTo: window.location.origin + "/energy" }
          })
        : await client.auth.signOut({ scope: "local" });
      if (result.error) throw result.error;
      if (!signIn) {
        setReading(null);
        setTeslaReading(null);
      }
    } catch {
      setAuthError(signIn ? "Accesso Google non riuscito. Riprova." : "Disconnessione non riuscita. Riprova.");
    } finally {
      setPending(false);
    }
  }

  const value = {
    configured: Boolean(client), ready, session, pending, authError,
    reading: userId && reading?.userId === userId ? reading : null,
    tesla: userId && teslaReading?.userId === userId ? teslaReading.sample : null,
    signIn: () => changeSession(true), signOut: () => changeSession(false)
  };
  return <EnergyContext.Provider value={value}>{children}</EnergyContext.Provider>;
}
const romeDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome" });

export function energyDate(date = new Date()) {
  return romeDate.format(date);
}

export async function readEnergyTotals(signal, date, range, windowEnd) {
  if (!client) return [];
  const [year, month] = date.split("-").map(Number);
  const start = windowEnd ? date : range === "month" ? date.slice(0, 7) + "-01" : year + "-01-01";
  const end = windowEnd ?? new Date(Date.UTC(year, range === "month" ? month : 12, 1)).toISOString().slice(0, 10);
  const { data, error } = await client.rpc("afore_chart_energy", {
    plant: siteId, first_day: start, last_day: end, resolution: range === "month" ? "day" : "month",
  }).abortSignal(signal);
  if (error) throw error;
  if (start <= "2026-12-12" && end > "2026-12-11") {
    const corrections = await client.from("afore_telemetry_samples").select("sample")
      .eq("site_id", siteId).eq("source", "pv_reconstruction_v1").abortSignal(signal);
    for (const { sample } of corrections.data ?? []) {
      const bucket = range === "month" ? sample.day : sample.day.slice(0, 7) + "-01";
      const row = data.find(item => item.bucket === bucket);
      if (Number.isFinite(row?.measurements?.solar) && Number.isFinite(sample.additional_kwh)) {
        row.measurements.solar += sample.additional_kwh;
        row.estimatedSolar = true;
      }
    }
  }
  return data;
}

export async function readEnergyDay(signal, selectedDay = energyDate()) {
  const utcMidnight = Date.parse(selectedDay + "T00:00:00Z");
  const start = new Date(utcMidnight - 2 * 3600000);
  const end = new Date(Math.min(Date.now(), utcMidnight + 24 * 3600000));
  const rows = [];
  let cursor = start.toISOString();
  while (!signal.aborted) {
    const { data, error } = await client.from("afore_telemetry_samples")
      .select("sample_timestamp,measurements:sample->measurements,mapping:sample->mapping")
      .eq("site_id", siteId).eq("source", "afore_solarman_v5")
      .gt("sample_timestamp", cursor).lte("sample_timestamp", end.toISOString())
      .order("sample_timestamp").limit(750).abortSignal(signal);
    if (error) throw error;
    if (!data.length) break;
    rows.push(...data.filter(row => energyDate(new Date(row.sample_timestamp)) === selectedDay));
    cursor = data.at(-1).sample_timestamp;
    if (data.length < 750) break;
  }
  if (selectedDay === "2026-12-11" || selectedDay === "2026-12-12") {
    for (const row of rows) {
      if (row.mapping?.pv_register !== 560 || row.mapping.pv_registers) continue;
      const m = row.measurements;
      if (!(m?.pv_power_w > 0) || ![m.load_power_w, m.grid_export_w, m.grid_import_w,
        m.battery_power_w].every(Number.isFinite)) continue;
      const balance = m.load_power_w + m.grid_export_w - m.grid_import_w - m.battery_power_w;
      if (balance > m.pv_power_w) {
        m.pv_power_w = balance;
        row.estimatedSolar = true;
      }
    }
  }
  return rows;
}

export async function readTeslaOdometer() {
  if (!client) return [];
  const { data, error } = await client.from("afore_telemetry_samples").select("sample")
    .eq("site_id", siteId).eq("source", "tesla_odometer")
    .order("sample_timestamp", { ascending: false }).limit(160);
  if (error) throw error;
  return data.map(row => row.sample);
}

export async function readTeslaAppSummaries() {
  if (!client) return [];
  const { data, error } = await client.from("afore_telemetry_samples").select("sample")
    .eq("site_id", siteId).eq("source", "tesla_app_charge_summary")
    .order("sample_timestamp").limit(24);
  if (error) throw error;
  return data.map(row => row.sample);
}

export async function readTeslaChargeHistory() {
  if (!client) return [];
  const { data, error } = await client.from("afore_telemetry_samples").select("sample")
    .eq("site_id", siteId).in("source", ["tesla_charge_history", "tesla_charge_telemetry"])
    .order("sample_timestamp", { ascending: false }).limit(900);
  if (error) throw error;
  const sessions = data.map(row => row.sample);
  const invoices = sessions.filter(row => row.source === "tesla_charge_history");
  return sessions.filter(row => row.source !== "tesla_charge_telemetry" ||
    row.home === true || !invoices.some(invoice =>
      Math.abs(Date.parse(invoice.sample_timestamp) - Date.parse(row.sample_timestamp)) <= 300000 &&
      Math.abs(invoice.kwh - row.kwh) <= Math.max(2, invoice.kwh * .2)));
}

export async function diagnosticRows(events, signal, before, limit) {
  let q=client.from("afore_telemetry_samples").select(events?"sample":"sample_timestamp,m:sample->measurements,alerts:sample->alerts")
    .eq("site_id",siteId).eq("source",events?"energy_diagnostics":"afore_solarman_v5");
  if(before) q=q.lt("sample_timestamp",before);
  const {data,error}=await q.order("sample_timestamp",{ascending:false}).limit(limit).abortSignal(signal);
  if(error) throw error;
  return events?data.map(r=>r.sample):data;
}

export async function readHomeCharges(signal,day,range) {
  const daily=range==="day";
  const from=Date.parse(day+(daily?"":range==="month"?"-01":"-01-01")+"T00:00:00Z");
  const end=new Date(from);
  if(daily) end.setUTCDate(end.getUTCDate()+1);
  else if(range==="month") end.setUTCMonth(end.getUTCMonth()+1);
  else end.setUTCFullYear(end.getUTCFullYear()+1);
  let cursor=new Date(from-3*3600000).toISOString();
  const result=[];
  while(!signal.aborted){
    const {data,error}=await client.from("afore_telemetry_samples")
      .select(daily?"sample_timestamp,home:sample->home_connected,state:sample->connection_state,observed:sample->observed_at,until:sample->valid_until,power:sample->measurements->tesla_charge_power_w":"sample_timestamp,home:sample->home,date:sample->date,kwh:sample->kwh")
      .eq("site_id",siteId).eq("source",daily?"tesla_home":"tesla_charge_telemetry")
      .gt("sample_timestamp",cursor).lt("sample_timestamp",end.toISOString())
      .order("sample_timestamp").limit(900).abortSignal(signal);
    if(error)throw error;
    result.push(...data);
    if(data.length<900)break;
    cursor=data.at(-1).sample_timestamp;
  }
  return result;
}

// Only used if the annual and monthly aggregations are unavailable.
export async function readMeterMonth(signal, key) {
  const [year, month] = key.split("-").map(Number);
  let cursor = new Date(Date.UTC(year,month-1,1,-3)).toISOString();
  const end = new Date(Date.UTC(year,month,1)).toISOString();
  const totals = {};
  const fields = {jaecoo:"jaecoo_power_w", heatPump:"heat_pump_power_w", airConditioner:"air_conditioner_power_w"};
  const projection = Object.entries(fields).map(([id,f])=>id+":sample->measurements->"+f).join(",");
  let prev;
  while (!signal.aborted) {
    const {data,error} = await client.from("afore_telemetry_samples")
      .select("sample_timestamp,"+projection).eq("site_id",siteId).eq("source","afore_solarman_v5")
      .gt("sample_timestamp",cursor).lt("sample_timestamp",end)
      .order("sample_timestamp").limit(900).abortSignal(signal);
    if(error) throw error;
    for(const row of data){
      const t=Date.parse(row.sample_timestamp);
      if(energyDate(new Date(t)).slice(0,7)!==key) continue;
      const dt=t-prev?.t;
      if(dt>0 && dt<=25000) for(const id of Object.keys(fields)){
        if(Number.isFinite(row[id]) && Number.isFinite(prev[id]))
          totals[id]=(totals[id]??0)+(row[id]+prev[id])*(dt/1000)/7200000;
      }
      prev={...row,t};
    }
    if(data.length<900)break;
    cursor=data.at(-1).sample_timestamp;
  }
  return {bucket:key+"-01",measurements:totals};
}

export async function readPc(days, signal) {
  const base = source => client.from("afore_telemetry_samples").select("sample")
    .eq("site_id",siteId).eq("source",source).order("sample_timestamp",{ascending:false});
  const since=new Date(Date.now()-(days*24+1)*3600000).toISOString();
  const [recent,history]=await Promise.all([
    base("esyy_pc").limit(days?125:1).abortSignal(signal),
    days?base("esyy_pc_hour").gte("sample_timestamp",since).limit(730).abortSignal(signal):null
  ]);
  if(recent.error||history?.error)throw Error("PC");
  return [...(history?.data||[]).flatMap(r=>r.sample.rows),...recent.data.map(r=>r.sample)];
}

export async function readEmsChanges(signal){
  const {data,error}=await client.from("afore_telemetry_samples").select("sample_timestamp,sample")
    .eq("site_id",siteId).eq("source","ems_change").order("sample_timestamp",{ascending:false}).limit(100).abortSignal(signal);
  if(error)throw error;
  return data.filter(r=>Object.values(r.sample.changes).some(([a,b])=>a!=null&&b!=null&&a!==b));
}

export async function savePcAlert(value,ems=false) {
  const {error}=await client.auth.updateUser({data:{[ems?"ems_alert":"pc_alert"]:value}});
  if(error)throw error;
}
