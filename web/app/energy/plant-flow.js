import Image from "next/image";
import styles from "./energy.module.css";

const powerFormat = new Intl.NumberFormat("it-IT", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3
});

const paths = {
  solar: "M 365 98 V 155 Q 365 178 388 178 H 478 Q 500 178 500 201 V 302",
  home: "M 510 303 L 529 284 Q 536 277 547 277 H 577 Q 595 277 595 259 V 250",
  grid: "M 875 96 V 282 Q 875 311 846 311 H 510",
  battery: "M 489 319 L 459 346 Q 445 358 445 373",
  tesla: "M 505 319 V 329 Q 505 343 519 343 H 531",
  jaecoo: "M 489 311 H 286 Q 261 311 261 336 V 421"
};

const chargePoints = {
  tesla: [531, 343],
  jaecoo: [261, 421]
};

function Flow({ area, active = false, reverse = false }) {
  return (
    <g className={styles.flow} data-area={area} data-active={active}
      data-direction={active ? (reverse ? "reverse" : "forward") : "idle"}>
      <path className={styles.flowShadow} d={paths[area]} />
      <path className={styles.flowTrack} d={paths[area]} />
      {active && <path pathLength="100" className={styles.flowPulse} d={paths[area]} />}
      {chargePoints[area] && <circle className={styles.chargePoint}
        cx={chargePoints[area][0]} cy={chargePoints[area][1]} r="6" />}
    </g>
  );
}

function Pin({ area, label, value, active = false, caption }) {
  return (
    <div className={styles.pin} data-area={area} data-active={active}>
      <span className={styles.pinLabel}>{label}</span>
      {value !== undefined && (
        <strong className={styles.pinPower}>
          {Number.isFinite(value)
            ? <>{powerFormat.format(value / 1000)} <span className={styles.unit}>kW</span></>
            : <span aria-label="Misura non disponibile">—</span>}
        </strong>
      )}
      {caption && <span className={styles.pinCaption}>{caption}</span>}
    </div>
  );
}

export default function PlantFlow({ measurements, current, pvCandidate, weather }) {
  const { pv_power_w: pv, load_power_w: home, grid_import_w: imported, grid_export_w: exported } = measurements;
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
    <figure className={styles.plant} aria-label="Schema dell’impianto">
      <div className={styles.scene} data-phase={weather?.phase} data-weather={weather?.scene}>
        <Image src="/energy-home-jaecoo.webp" alt="Casa con pannelli solari e batteria, Tesla alla colonnina, Jaecoo 7 con presa dedicata e traliccio della rete elettrica"
          fill priority unoptimized sizes="(max-width: 700px) 94vw, 940px" />
        <div className={styles.weatherLayer} aria-hidden="true" />
        <svg className={styles.flowOverlay} viewBox="0 0 1000 562.5" aria-hidden="true">
          <Flow area="battery" />
          <Flow area="tesla" />
          <Flow area="jaecoo" />
          <Flow area="solar" active={solarActive} />
          <Flow area="home" active={homeActive} />
          <Flow area="grid" active={gridActive} reverse={exporting} />
        </svg>
        <div className={styles.pins} aria-label="Misure elettriche">
          <Pin area="solar" label="Fotovoltaico" value={pv ?? null} active={solarActive} />
          <Pin area="home" label="Casa" value={home ?? null} active={homeActive} />
          <Pin area="grid" label="Rete" value={gridPower} caption={gridLabel} active={gridActive} />
          <Pin area="inverter" label="Inverter" active={solarActive || homeActive || gridActive} />
          <Pin area="battery" label="Batteria" />
          <Pin area="tesla" label="Tesla" />
          <Pin area="jaecoo" label="Jaecoo 7" />
        </div>
      </div>
      {weather && <div className={styles.weatherNote}>
        <span aria-hidden="true">{weather.phase === "night" ? "☾" : "☀"}</span>
        <span>{weather.place} · {weather.phase === "night" ? "Notte" : "Giorno"} · {weather.label} · {weather.degrees} °C</span>
        <a href="https://open-meteo.com/">Open-Meteo</a>
      </div>}
      <figcaption className={styles.plantNote}>
        {pvCandidate ? "Produzione FV da validare. " : ""}
        Batteria e Tesla: telemetria da collegare. Jaecoo 7: misuratore Shelly in programma.
      </figcaption>
    </figure>
  );
}
