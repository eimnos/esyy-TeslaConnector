"use client";

import { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_ENERGY_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_ENERGY_SUPABASE_KEY;
const client = url && key ? createClient(url, key, {
  auth: { flowType: "pkce", storageKey: "esyy-energy-auth" }
}) : null;
const siteId = "esyy-home";

export async function readLedgerSeed() {
  if (!client) return null;
  const {data,error} = await client.from("afore_telemetry_samples").select("sample")
    .eq("site_id",siteId).eq("source","energy_ledger_seed")
    .order("sample_timestamp",{ascending:false}).limit(1).maybeSingle();
  if (error) throw error;
  return data?.sample ?? null;
}

export function useEnergyCloud() {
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

    async function refreshTesla() {
      if (teslaInFlight || Date.now() - lastTeslaRead < 15000) return;
      teslaInFlight = true;
      lastTeslaRead = Date.now();
      try {
        const result = await client.from("afore_telemetry_samples")
          .select("sample").eq("site_id", siteId).eq("source", "tesla_home")
          .order("sample_timestamp", { ascending: false }).limit(1).maybeSingle();
        if (active) setTeslaReading({ userId, sample: result.error ? null : result.data?.sample });
      } catch {
        if (active) setTeslaReading({ userId, sample: null });
      } finally {
        teslaInFlight = false;
      }
    }
    async function refresh() {
      if (!active || inFlight || document.visibilityState === "hidden") return;
      inFlight = true;
      try {
        const access = await client.from("afore_site_readers").select("site_id")
          .eq("site_id", siteId).maybeSingle();
        if (!active) return;
        if (access.error || !access.data) {
          setReading({ userId, state: access.error ? "error" : "denied" });
          setTeslaReading(null);
          return;
        }
        void refreshTesla();
        const result = await client.from("afore_telemetry_samples")
          .select("sample,sample_timestamp").eq("site_id", siteId).eq("source", "afore_solarman_v5")
          .order("sample_timestamp", { ascending: false }).limit(1).maybeSingle();
        if (!active) return;
        if (result.error) {
          setReading({ userId, state: "error" });
        } else if (result.data) {
          const { sample, sample_timestamp } = result.data;
          setReading({ userId, state: "ready", sample: { ...sample, sample_timestamp } });
        } else {
          setReading({ userId, state: "empty" });
        }
      } catch {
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
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [userId]);

  useEffect(() => {
    const remaining = Date.parse(teslaReading?.sample?.valid_until) - Date.now();
    if (!(remaining > 0) || remaining > 2_147_483_647) return;
    const timer = setTimeout(() => {
      setTeslaReading((current) => current === teslaReading ? null : current);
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

  return {
    configured: Boolean(client), ready, session, pending, authError,
    reading: userId && reading?.userId === userId ? reading : null,
    tesla: userId && teslaReading?.userId === userId ? teslaReading.sample : null,
    signIn: () => changeSession(true), signOut: () => changeSession(false)
  };
}
const romeDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome" });

export function energyDate(date = new Date()) {
  return romeDate.format(date);
}

export async function readEnergyDay(signal, selectedDay = energyDate()) {
  const utcMidnight = Date.parse(selectedDay + "T00:00:00Z");
  const start = new Date(utcMidnight - 2 * 3600000);
  const end = new Date(Math.min(Date.now(), utcMidnight + 24 * 3600000));
  const rows = [];
  let cursor = start.toISOString();
  while (!signal.aborted) {
    const { data, error } = await client.from("afore_telemetry_samples")
      .select("sample_timestamp,measurements:sample->measurements")
      .eq("site_id", siteId).eq("source", "afore_solarman_v5")
      .gt("sample_timestamp", cursor).lte("sample_timestamp", end.toISOString())
      .order("sample_timestamp").limit(750).abortSignal(signal);
    if (error) throw error;
    if (!data.length) break;
    rows.push(...data.filter(row => energyDate(new Date(row.sample_timestamp)) === selectedDay));
    cursor = data.at(-1).sample_timestamp;
    if (data.length < 750) break;
  }
  return rows;
}
