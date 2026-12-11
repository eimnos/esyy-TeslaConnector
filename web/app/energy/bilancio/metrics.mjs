export const present = value => typeof value === "number" && Number.isFinite(value);
export const dieselReference = { price: 2.159, date: "10/12/2026" };

export function calculateMonth(item, params, sessions, sessionPrice, reference = dieselReference.price) {
  const baseline = present(item.use) && present(params.buy) ? item.use * params.buy : null;
  const bill = item.bill ?? (present(item.buy) && present(params.buy) ? item.buy * params.buy : null);
  const gse = item.gse ?? (present(item.sold) && present(params.sell) ? item.sold * params.sell : null);
  const net = present(bill) && present(gse) ? bill - gse : null;
  const prices = sessions.map(sessionPrice);
  const missingPrices = prices.filter(value => !present(value)).length;
  const sheetCost = present(item.evCost) && present(item.sucCost) ? item.evCost + item.sucCost : null;
  const chargingCost = item.totalChargingCost ?? sheetCost;
  const knownSessionCost = sum(prices);
  const historicalDiesel = item.historicalDiesel ?? item.source?.[24];
  const estimatedKm = item.estimatedKm ?? item.source?.[23];
  const dieselPrice = params.diesel ?? (present(historicalDiesel) && historicalDiesel > 0 ? historicalDiesel : reference);
  const distance = item.km ?? estimatedKm;
  const dieselCost = present(distance) && params.dieselConsumption > 0
    ? distance * params.dieselConsumption * dieselPrice / 100 : null;
  return {
    ...item, estimatedKm, distance, baseline, bill, gse, net, billActual: present(item.bill),
    saving: present(baseline) && present(net) ? baseline - net : null,
    estimated: !present(item.bill) || !present(item.gse),
    chargingCost, knownSessionCost, missingPrices, dieselCost,
    dieselReferenceUsed: !present(params.diesel) && !(historicalDiesel > 0) && present(dieselCost),
    ledgerEnergy: present(item.ev) && present(item.suc) ? item.ev + item.suc : item.ev ?? item.suc,
    sessionEnergy: sum(sessions.map(session => session.kwh)),
    carSaving: present(chargingCost) && present(dieselCost) ? dieselCost - chargingCost : null,
  };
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
