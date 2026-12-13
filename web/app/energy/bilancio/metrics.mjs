export const present = value => typeof value === "number" && Number.isFinite(value);
export const dieselReference = { price: 2.157, date: "11/12/2026" };
export const sheetCutoff = "2026-12-10T19:22:00+01:00";
export const solarmanCutoff = "2026-12-11T16:55:00+01:00";
const solarmanGapStart = Date.parse("2026-12-10T23:45:00+01:00");
const solarmanGapEnd = Date.parse("2026-12-11T00:05:00+01:00");

// Energy integrated from the five-minute Solarman export after the sheet snapshot.
const meterFields = [
  ["use", 2, 409.3, 49.9685133333, "home", "load_power_w"],
  ["buy", 3, 357.2, 42.662455, "grid", "grid_import_w"],
  ["sold", 4, 29.9, 1.8016666667, "export", "grid_export_w"],
];

export function extendSheetMonth(item, cutoffSamples = [], dailyTotals = []) {
  const cutoff = Date.parse(solarmanCutoff);
  const result = { ...item };
  for (const [field, index, baseline, solarmanEnergy, metric, power] of meterFields) {
    if (item[field] !== baseline || item.source?.[index] !== baseline) continue;
    const increments = dailyTotals
      .filter(row => row.bucket > solarmanCutoff.slice(0, 10))
      .map(row => row.measurements?.[metric]);
    for (let i = 1; i < cutoffSamples.length; i++) {
      const previous = cutoffSamples[i - 1];
      const current = cutoffSamples[i];
      const start = Date.parse(previous.sample_timestamp);
      const end = Date.parse(current.sample_timestamp);
      const elapsed = (end - start) / 1000;
      const a = previous.measurements?.[power];
      const b = current.measurements?.[power];
      const inGap = start >= solarmanGapStart && end <= solarmanGapEnd;
      if ((start >= cutoff || inGap) && elapsed > 0 && elapsed <= 25 && present(a) && present(b)) {
        increments.push((Math.max(0, a) + Math.max(0, b)) * elapsed / 7200000);
      }
    }
    result[field] += solarmanEnergy + (sum(increments) ?? 0);
  }
  return result;
}

export function calculateMonth(item, params, sessions, sessionPrice, reference = dieselReference.price) {
  const baseline = present(item.use) && present(params.buy) ? item.use * params.buy : null;
  const bill = item.bill ?? (present(item.buy) && present(params.buy) ? item.buy * params.buy : null);
  const gse = item.gse ?? (present(item.sold) && present(params.sell) ? item.sold * params.sell : null);
  const net = present(bill) && present(gse) ? bill - gse : null;
  const prices = sessions.map(sessionPrice);
  const missingPrices = prices.filter(value => !present(value)).length;
  const sheetCost = present(item.evCost) && present(item.sucCost) ? item.evCost + item.sucCost : null;
  const knownSessionCost = sum(prices);
  const sessionEnergy = sum(sessions.map(session => session.kwh));
  const chargingCost = item.sessionsComplete
    ? (missingPrices ? null : knownSessionCost ?? 0)
    : item.totalChargingCost ?? sheetCost;
  const historicalDiesel = item.historicalDiesel ?? item.source?.[24];
  const estimatedKm = item.estimatedKm ?? item.source?.[23];
  const dieselPrice = params.diesel ?? (present(historicalDiesel) && historicalDiesel > 0 ? historicalDiesel : reference);
  const distance = item.km ?? estimatedKm;
  const dieselCost = present(distance) && params.dieselConsumption > 0
    ? distance * params.dieselConsumption * dieselPrice / 100 : null;
  return {
    ...item, estimatedKm, distance, baseline, bill, gse, net, billActual: present(item.bill),
    gseActual: present(item.gse),
    actualUnit: item.use > 0 && present(net) ? net / item.use : null,
    baselineUnit: item.use > 0 && present(baseline) ? baseline / item.use : null,
    saving: present(baseline) && present(net) ? baseline - net : null,
    estimated: !present(item.bill) || !present(item.gse),
    chargingCost, knownSessionCost, missingPrices, dieselCost,
    dieselReferenceUsed: !present(params.diesel) && !(historicalDiesel > 0) && present(dieselCost),
    ledgerEnergy: item.sessionsComplete ? sessionEnergy ?? 0
      : present(item.ev) && present(item.suc) ? item.ev + item.suc : item.ev ?? item.suc,
    sessionEnergy,
    carSaving: present(chargingCost) && present(dieselCost) ? dieselCost - chargingCost : null,
  };
}

export function monthlyComparisons(history, month, field) {
  const [year, selected] = month.split("-").map(Number);
  const offset = months => new Date(Date.UTC(year, selected - 1 + months, 1)).toISOString().slice(0, 7);
  const read = months => history.find(row => row.month === offset(months))?.[field];
  const recent = [-1, -2, -3].map(read);
  const current = read(0);
  return [
    ["Mese precedente", read(-1)],
    ["Stesso mese anno scorso", read(-12)],
    ["Media 3 mesi precedenti", recent.every(present) ? sum(recent) / 3 : null],
  ].map(([label, reference]) => ({
    label, reference, change: present(current) && present(reference) ? current - reference : null,
    percent: present(current) && present(reference) && reference !== 0
      ? (current - reference) / Math.abs(reference) : null,
  }));
}

export function teslaSessionCost(session, rule, monthlyRate) {
  if (rule === "home") return present(monthlyRate) ? session.kwh * monthlyRate : null;
  if (present(session.cost)) return session.cost;
  return rule === "free" ? 0 : null;
}

export function sum(values) {
  const known = values.filter(present);
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
}

export function totals(rows) {
  return Object.fromEntries(["use", "buy", "sold", "baseline", "bill", "gse", "net", "saving", "ledgerEnergy", "km", "estimatedKm", "chargingCost", "knownSessionCost", "sessionEnergy", "missingPrices", "dieselCost", "carSaving"].map(key => {
    const values = rows.map(row => row[key]);
    return [key, { value: sum(values), covered: values.filter(present).length }];
  }));
}

export function recovery(rows, latestMonth, field, capital) {
  if (!present(capital) || capital <= 0) return null;
  const known = rows.filter(row => present(row[field]));
  const recovered = sum(known.map(row => row[field]));
  if (!present(recovered)) return { capital };
  let running = 0;
  const reached = known.find(row => (running += row[field]) >= capital);
  const current = new Date(`${latestMonth}-01T00:00:00Z`);
  const twelveMonthsAgo = new Date(current);
  twelveMonthsAgo.setUTCMonth(current.getUTCMonth() - 12);
  const recent = known.filter(row => row.month >= twelveMonthsAgo.toISOString().slice(0, 7) && row.month < latestMonth);
  const pace = recent.length >= 3 ? sum(recent.map(row => row[field])) / recent.length : null;
  let projected = null;
  if (!reached && pace > 0) {
    const months = Math.ceil((capital - recovered) / pace);
    if (months <= 1200) {
      current.setUTCMonth(current.getUTCMonth() + months - 1);
      projected = current.toISOString().slice(0, 7);
    }
  }
  return { capital, recovered, reached: reached?.month, projected, pace };
}

export function homeTariff(month, lookup) {
  const current = lookup(month);
  if (current?.billActual) {
    return { rate: current.actualUnit, source: current.gseActual ? "Bolletta e GSE" : "Bolletta · GSE stimato" };
  }
  const [year, index] = month.split("-").map(Number);
  const recent = [1,2,3].map(offset => {
    const key = new Date(Date.UTC(year,index-1-offset,1)).toISOString().slice(0,7);
    return lookup(key)?.actualUnit;
  }).filter(present);
  if (recent.length) return {
    rate: sum(recent)/recent.length,
    source: recent.length===3 ? "Media mobile 3 mesi" : "Media parziale · "+recent.length+"/3 mesi"
  };
  return present(current?.actualUnit)
    ? {rate:current.actualUnit,source:"Stima del mese · storico assente"}
    : {rate:null,source:"Dati insufficienti"};
}
