"use client";

import { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_ENERGY_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_ENERGY_SUPABASE_KEY;
const client = url && key ? createClient(url, key, {
  auth: { flowType: "pkce", storageKey: "esyy-energy-auth" }
}) : null;
const siteId = "esyy-home";

export function useEnergyCloud() {
  const [session, setSession] = useState(null);
  const [ready, setReady] = useState(!client);
  const [reading, setReading] = useState(null);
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
    async function refresh() {
      if (!active || inFlight || document.visibilityState === "hidden") return;
      inFlight = true;
      try {
        const access = await client.from("afore_site_readers").select("site_id")
          .eq("site_id", siteId).maybeSingle();
        if (!active) return;
        if (access.error || !access.data) {
          setReading({ userId, state: access.error ? "error" : "denied" });
          return;
        }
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
    const timer = setInterval(refresh, 10000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [userId]);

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
      if (!signIn) setReading(null);
    } catch {
      setAuthError(signIn ? "Accesso Google non riuscito. Riprova." : "Disconnessione non riuscita. Riprova.");
    } finally {
      setPending(false);
    }
  }

  return {
    configured: Boolean(client), ready, session, pending, authError,
    reading: userId && reading?.userId === userId ? reading : null,
    signIn: () => changeSession(true), signOut: () => changeSession(false)
  };
}
