import { useState, useEffect } from "react";
import { readEmsPanel, submitEmsChange } from "./use-energy-cloud";
import Image from "next/image";
import styles from "./energy.module.css";

const powerFormat = new Intl.NumberFormat("it-IT", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3
});
const clockFormat = new Intl.DateTimeFormat("it-IT", { timeStyle: "short", timeZone: "Europe/Rome" });
const sampleToleranceMs = 20_000;
const precipitation = Array.from({length: 42}, (_, i) => ({
  "--x": `${5 + (i * 37) % 91}%`,
  "--y": `${19 + (i * 43) % 80}%`,
  "--scale": .65 + (i % 5) * .14
}));

const stars = precipitation.slice(0, 25).map((style, index) => ({
  ...style, "--y": `${30 + index * 29 % 65}%`
}));

const topology = {
  solar: { path: "M 325 217 V 250 Q 325 268 344 268 H 420 Q 440 268 440 286 V 581 Q 440 605 464 605 H 490" },
  grid: { path: "M 840 167 V 245 Q 840 268 817 268 H 581 Q 560 268 560 289 V 581 Q 560 605 536 605 H 510" },
  home: { path: "M 490 620 H 200 Q 180 620 180 640 V 661" },
  battery: { path: "M 510 620 H 808 Q 829 620 829 641 V 661" },
  climate: { path: "M 180 661 V 686 Q 180 705 160 705 H 138 Q 118 705 118 726 V 794" },
  charging: { path: "M 180 661 Q 180 675 195 675 H 378" },
  jaecoo: { path: "M 378 675 Q 398 675 398 696 V 730", endpoint: [398, 730] },
  tesla: { path: "M 378 675 H 629 Q 650 675 650 696 V 730", endpoint: [650, 730] }
};

function Flow({ area, active = false, reverse = false, connected = false }) {
  const { path, endpoint } = topology[area];
  return (
    <g className={styles.flow} data-area={area} data-active={active} data-connected={connected}
      data-direction={active ? (reverse ? "reverse" : "forward") : "idle"}>
      <path className={styles.flowShadow} d={path} />
      <path className={styles.flowTrack} d={path} />
      {active && <path pathLength="100" className={styles.flowPulse} d={path} />}
      {endpoint && <circle className={styles.chargePoint} cx={endpoint[0]} cy={endpoint[1]} r="7" />}
    </g>
  );
}

function ChargeMode() {
  const [panel,setPanel]=useState(null);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true;
    async function refresh(){
      try {const data=await readEmsPanel(); if(active)setPanel(data);}
      catch {if(active)setPanel(null);}
    }
    refresh();
    const timer=setInterval(refresh,15000);
    return ()=>{active=false;clearInterval(timer);};
  },[]);
  const snapshot=panel?.snapshot;
  if(typeof snapshot?.solar!=="boolean") return null;
  const waiting=panel.requests.some(r=>Date.parse(r.snapshot)===Date.parse(snapshot.timestamp));
  async function toggle(){
    const value=!snapshot.solar;
    const description=value?"Tesla · Autoconsumo":"Tesla · Ricarica";
    if(!window.confirm(description+"\n"+(value?
      "Consenti regolazione, stop e ripartenza automatici a casa in base al surplus FV? Rimane attivo anche nelle prossime sessioni. Con dati mancanti la regolazione si sospende.":
      "Tornare al limite di rete abituale? Se l’auto è in pausa dovrai riavviarla dalla Tesla.")))return;
    setBusy(true);
    try {
      await submitEmsChange(snapshot.timestamp,{kind:"tesla",value,description});
      setPanel({...panel,requests:[{snapshot:snapshot.timestamp}]});
    } catch {window.alert("Invio non confermato. Controlla lo storico EMS.");}
    finally {setBusy(false);}
  }
  return <button type="button" className={styles.chargeMode} aria-pressed={snapshot.solar}
    disabled={waiting||busy||Math.abs(Date.now()-Date.parse(snapshot.timestamp))>180000}
    onClick={toggle}>{waiting||busy?"Attendi…":snapshot.solar?"☀ Autoconsumo":"ϟ Ricarica"}</button>;
}

function Pin({ area, label, value, active = false, caption, soc, approximate = false, onSelect }) {
  const hasSoc = Number.isFinite(soc) && soc >= 0 && soc <= 100;
  const Tag = onSelect ? "button" : "div";
  return (
    <Tag {...(onSelect && { type: "button", onClick: () => onSelect(area) })} className={styles.pin} data-area={area} data-active={active}
      style={hasSoc ? { "--soc": `${soc}%` } : undefined}>
      <span className={styles.pinLabel}>{label}</span>
      {value !== undefined && (
        <strong className={styles.pinPower}>
          {Number.isFinite(value)
            ? <>{approximate && "≈ "}{powerFormat.format(value / 1000)} <span className={styles.unit}>kW</span></>
            : <span aria-label="Misura non disponibile">—</span>}
        </strong>
      )}
      {caption && <span className={styles.pinCaption}>{caption}</span>}
      {hasSoc && <span className={styles.pinSoc}>SOC {soc}%</span>}
    </Tag>
  );
}

export default function PlantFlow({ measurements, current, timestamp, weather, tesla, lastJaecoo, onSelect }) {
  const { pv_power_w: pv, load_power_w: home, grid_import_w: imported, grid_export_w: exported } = measurements;
  const battery = measurements.battery_power_w;
  const batterySoc = measurements.battery_soc_pct;
  const batteryPowerKnown = Number.isFinite(battery);
  const batteryActive = Boolean(current && batteryPowerKnown && battery !== 0);
  const batteryCaption = !batteryPowerKnown ? "Misura non disponibile"
    : battery > 0 ? "Scarica" : battery < 0 ? "Carica" : "Nessun flusso";
  const teslaUntil = Date.parse(tesla?.valid_until);
  const showTesla = tesla?.home_connected === true;
  const lastTesla = showTesla && (tesla.last_known || !(teslaUntil > Date.now()));
  const teslaSoc = tesla?.measurements?.tesla_soc_pct;
  const teslaPower = showTesla ? tesla.measurements?.tesla_charge_power_w : undefined;
  const teslaEstimate = showTesla && tesla.measurements?.tesla_charge_power_method === "voltage_current_estimate";
  const teslaActive = !lastTesla && Number.isFinite(teslaPower) && teslaPower > 0;
  const teslaObserved = showTesla ? Date.parse(tesla.observed_at) : NaN;
  const homeObserved = Date.parse(timestamp);
  const subtractTesla = Boolean(current && teslaActive && Number.isFinite(home) && home >= teslaPower &&
    homeObserved + sampleToleranceMs >= teslaObserved && homeObserved <= teslaUntil);
  const climatePower = measurements.climate_power_w;
  const climateKnown = current && Number.isFinite(climatePower) && climatePower >= 0;
  const climateActive = climateKnown && climatePower > 0;
  const vehicleLoad = subtractTesla ? teslaPower : 0;
  const liveJaecoo = measurements.jaecoo_power_w;
  const lastJaecooAt = Date.parse(lastJaecoo?.sample_timestamp);
  const jaecooAge = Date.now() - lastJaecooAt;
  const sampleGap = homeObserved - lastJaecooAt;
  const jaecooRecent = current && sampleGap > 0 && sampleGap <= sampleToleranceMs && jaecooAge <= sampleToleranceMs;
  const jaecooPower = Number.isFinite(liveJaecoo) ? liveJaecoo
    : jaecooRecent ? lastJaecoo.sample.measurements.jaecoo_power_w : null;
  const jaecooKnown = current && Number.isFinite(jaecooPower) && jaecooPower >= 0;
  const jaecooActive = jaecooKnown && jaecooPower > 0;
  const subtractJaecoo = jaecooActive && Number.isFinite(home) && home >= vehicleLoad + jaecooPower;
  const separateVehicles = vehicleLoad + (subtractJaecoo ? jaecooPower : 0);
  const subtractClimate = climateActive && Number.isFinite(home) && home >= separateVehicles + climatePower;
  const displayHome = Number.isFinite(home) ? home - separateVehicles - (subtractClimate ? climatePower : 0) : null;
  const excluded = [subtractTesla && "Tesla", subtractJaecoo && "Jaecoo", subtractClimate && "clima"].filter(Boolean);
  const houseCaption = excluded.length ? "Al netto di " + excluded.join(", ") : undefined;
  const hasGrid = Number.isFinite(imported) && Number.isFinite(exported);
  const importing = hasGrid && imported > 0 && exported === 0;
  const exporting = hasGrid && exported > 0 && imported === 0;
  const atZero = hasGrid && imported === 0 && exported === 0;
  const gridLabel = importing ? "Prelievo" : exporting ? "Immissione"
    : atZero ? "Nessuno scambio" : "Verso non disponibile";
  const gridPower = importing ? imported : exporting ? exported : atZero ? 0 : null;
  const solarActive = Boolean(current && pv > 0);
  const homeActive = Boolean(current && home > 0);
  const gridActive = Boolean(current && (importing || exporting));

  return (
    <figure className={styles.plant} aria-label="Schema dell’impianto" data-phase={weather?.phase} data-weather={weather?.scene}>
      <div className={styles.weatherStage}>
        <div className={styles.weatherSky} aria-hidden="true">
          <span className={styles.weatherDisc} />
          <span className={styles.cloud} /><span className={styles.cloud} /><span className={styles.cloud} />
          {weather?.phase === "night" && ["clear", "partly"].includes(weather.scene) && stars.map((style, index) =>
            <span key={index} className={styles.star} style={style} />
          )}
          {weather?.scene === "storm" && <span className={styles.lightning} />}
        </div>
        <div className={styles.scene} data-phase={weather?.phase} data-weather={weather?.scene}>
          <Image src="/energy-home-portrait.webp" alt="Impianto visto dall’alto, casa con pannelli, rete e due auto parallele sul vialetto"
            fill priority unoptimized sizes="(max-width: 680px) 94vw, 600px" />
          <div className={styles.houseLights} aria-hidden="true"><span /><span /><span /></div>
          <svg className={styles.flowOverlay} viewBox="0 0 1000 1250" aria-hidden="true">
            <Flow area="battery" active={batteryActive} reverse={battery > 0} />
          <Flow area="charging" active={teslaActive || jaecooActive} connected={showTesla} />
          <Flow area="tesla" active={teslaActive} connected={showTesla} />
            <Flow area="jaecoo" active={jaecooActive} />
            <Flow area="climate" active={climateActive} />
            <Flow area="solar" active={solarActive} />
            <Flow area="home" active={homeActive} />
            <Flow area="grid" active={gridActive} reverse={exporting} />
          </svg>
          <div className={styles.pins} aria-label="Misure elettriche">
            <Pin onSelect={onSelect} area="solar" label="Fotovoltaico" value={pv ?? null} active={solarActive} />
            <Pin onSelect={onSelect} area="home" label="Casa" value={displayHome}
              caption={houseCaption} active={homeActive} approximate={subtractTesla} />
            <Pin onSelect={onSelect} area="grid" label="Rete" value={gridPower} caption={gridLabel} active={gridActive} />
            <Pin area="inverter" label="Inverter" active={solarActive || homeActive || gridActive || batteryActive} />
            <Pin onSelect={onSelect} area="battery" label="Batteria" value={batteryPowerKnown ? Math.abs(battery) : null}
              soc={batterySoc} caption={batteryCaption} active={batteryActive} />
            <ChargeMode />
            <Pin onSelect={onSelect} area="tesla" label="Tesla" value={showTesla ? teslaPower ?? null : undefined}
              soc={showTesla && Number.isFinite(teslaSoc) ? Math.round(teslaSoc) : undefined} active={teslaActive} approximate={teslaEstimate}
              caption={showTesla && <>
                {lastTesla ? "Ultimo dato" : teslaActive ? "In ricarica" : "Collegata"}
                {Number.isFinite(teslaObserved) && <> · <time dateTime={tesla.observed_at}>{clockFormat.format(teslaObserved)}</time></>}
              </>} />
            <svg className={styles.climateUnit} viewBox="0 0 52 38" aria-hidden="true">
              <rect x="1" y="1" width="50" height="36" rx="5" fill="#cadbe0" stroke="#284151" strokeWidth="2" />
              <circle cx="18" cy="19" r="11" fill="#314952" />
              <path d="M18 10Q25 12 20 18Q28 19 23 25Q20 28 17 21Q12 27 9 21Q8 16 16 17Z" fill="#99cbdc" />
              <path d="M34 14h10m-10 5h10m-10 5h10" stroke="#314952" strokeWidth="2" />
            </svg>
            <Pin onSelect={onSelect} area="climate" label="Clima" value={climateKnown ? climatePower : null}
              caption={climateKnown ? undefined : "Misura non disponibile"} active={climateActive} />
            <Pin area="jaecoo" label="Jaecoo 7" onSelect={onSelect} value={jaecooKnown ? jaecooPower : null}
              caption={jaecooActive ? "In ricarica" : jaecooKnown ? "Presa a riposo" : "Misura non disponibile"} active={jaecooActive} />
          </div>
        </div>
        {weather?.scene === "fog" && <div className={styles.fogBanks} aria-hidden="true" />}
        {["rain", "storm", "snow"].includes(weather?.scene) && (
          <div className={styles.precipitationLayer} aria-hidden="true">
            {precipitation.map((style, index)=><span key={index} className={styles.precipitation} style={style} />)}
          </div>
        )}
      </div>
    </figure>
  );
}
