const valid = n => Number.isFinite(n) && n >= 0;
const stamp = row => Date.parse(row.sample_timestamp);

export function homeSeries(rows, tesla, range) {
  const daily = range === "day";
  const sessions = new Map();
  if (!daily) for (const charge of tesla) {
    if (charge.home !== true || !valid(charge.kwh) || !charge.date) continue;
    const key = charge.date.slice(0,range === "month" ? 10 : 7);
    sessions.set(key,(sessions.get(key) ?? 0)+charge.kwh);
  }
  let index=0, car, lastOutlet;
  return rows.map(row=>{
    const m=row.measurements ?? {};
    const total=daily ? m.load_power_w : m.home;
    let ev, outlet, climate;
    if (daily) {
      const t=stamp(row);
      while (index<tesla.length && stamp(tesla[index])<=t) {
        const sample=tesla[index++];
        if (sample.state!=="unknown") car=sample;
      }
      if (car?.home===true && t<=Date.parse(car.until) && Date.parse(car.observed)<=t+20000)
        ev=car.power;
      if (valid(m.jaecoo_power_w)) lastOutlet={t,w:m.jaecoo_power_w};
      if (lastOutlet && t-lastOutlet.t<=20000) outlet=lastOutlet.w;
      climate=m.climate_power_w;
    } else {
      ev=sessions.get(row.bucket.slice(0,range==="month"?10:7));
      outlet=m.jaecoo;
      climate=m.climate;
    }
    const loads=[ev,outlet,climate].filter(valid);
    const net=total-loads.reduce((a,b)=>a+b,0);
    return {...row,measurements:{...m,netHome:valid(total)&&loads.length&&net>=0?net:null}};
  });
}
