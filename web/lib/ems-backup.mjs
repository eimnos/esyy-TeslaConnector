// Offline inspection only. No transport, device or cloud dependencies.
export const MAX_BACKUP_BYTES = 262144;
export function parseBackup(text) {
  if (typeof text !== "string" || new TextEncoder().encode(text).length > MAX_BACKUP_BYTES) throw new Error("Backup troppo grande (massimo 256 KiB).");
  const data = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data) || !data.holding || typeof data.holding !== "object" || Array.isArray(data.holding)) throw new Error("Formato richiesto: timestamp e oggetto holding.");
  if (typeof data.timestamp !== "string" || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(data.timestamp) || !Number.isFinite(Date.parse(data.timestamp))) throw new Error("Timestamp non valido o privo di fuso orario.");
  const entries = Object.entries(data.holding);
  if (!entries.length || entries.length > 65536) throw new Error("Backup vuoto o troppo esteso.");
  for (const [address, value] of entries) {
    if (!/^(0|[1-9]\d*)$/.test(address) || Number(address) > 65535 || !Number.isInteger(value) || value < 0 || value > 65535) throw new Error("Indirizzo o valore registro non valido.");
  }
  return { timestamp: data.timestamp, holding: Object.fromEntries(entries) };
}
export function decodeTime(value) {
  if (!Number.isInteger(value) || value < 0 || value > 65535) return null;
  const hour = value >> 8, minute = value & 255;
  return hour < 24 && minute < 60 ? String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0") : null;
}
export function inspectBackup(data) {
  const h = data.holding;
  const groups = [
    ["Ricarica AC", 2509, 2516],
    ["Carica forzata", 2517, 2524],
    ["Scarica forzata", 2525, 2532],
    ["Divieto di scarica", 2533, 2540],
    ["Limite SOC carica forzata", 2548, 2548]
  ].map(([label, start, end]) => {
    const missing = Array.from({length: end - start + 1}, (_, i) => start + i).filter(a => !Object.hasOwn(h, a));
    return { label, start, end, missing, available: end - start + 1 - missing.length };
  });
  const start = decodeTime(h[2509]), end = decodeTime(h[2510]);
  return {
    count: Object.keys(h).length, groups,
    schedules: groups.slice(0, 4).map(group => ({
      label: group.label,
      slots: Array.from({length: 4}, (_, index) => inspectSlot(h, group.start + index * 2, index + 1))
    })),
    parameters: inspectParameters(h),
    mode: h[2500] === 0 ? "SelfUse (interpretazione provvisoria)" : "Non confermata",
    firstAcSlot: start !== null && end !== null ? start + " – " + end : "Non disponibile o non valido",
    rows: Object.entries(h).sort((a,b) => Number(a[0])-Number(b[0]))
  };
}

function inspectSlot(holding, address, number) {
  const start = decodeTime(holding[address]);
  const end = decodeTime(holding[address + 1]);
  const present = Object.hasOwn(holding, address) && Object.hasOwn(holding, address + 1);
  let status = "Interpretazione oraria; attivazione non confermata";
  if (!present) status = "Dati incompleti";
  else if (start === null || end === null) status = "Orario non valido secondo la codifica HH/MM";
  else if (start === end) status = "Orari coincidenti: significato da confermare";
  else if (start > end) status = "Possibile passaggio a mezzanotte; supporto da confermare";
  return { number, address, start, end, status };
}

function inspectParameters(holding) {
  return [
    [2504, "Potenza massima carica AC"],
    [2505, "SOC massimo carica AC"],
    [2506, "SOC minimo scarica forzata"],
    [2507, "Potenza carica forzata"],
    [2508, "PDisChgMax · descrizione ambigua"],
    [2548, "SOC massimo carica forzata"]
  ].map(([address, label]) => {
    const raw = holding[address];
    const present = Object.hasOwn(holding, address);
    const inRange = Number.isInteger(raw) && raw >= 0 && raw <= 1000;
    const ambiguous = address === 2508;
    return { address, label, raw: present ? raw : null,
      percent: present && inRange && !ambiguous ? raw / 10 : null,
      status: !present ? "Non presente nel backup" : !inRange ? "Fuori intervallo documentato 0–1000" : ambiguous ? "Nome e descrizione discordanti nel documento; nessuna interpretazione applicata" : "Scala v1.4; compatibilità firmware da confermare"
    };
  });
}
