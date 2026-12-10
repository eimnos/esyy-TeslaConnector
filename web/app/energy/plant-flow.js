import Image from "next/image";
import styles from "./energy.module.css";

const powerFormat = new Intl.NumberFormat("it-IT", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3
});

function Power({ value }) {
  if (!Number.isFinite(value)) return <span aria-label="Misura non disponibile">—</span>;
  return <>{powerFormat.format(value / 1000)} <span className={styles.unit}>kW</span></>;
}

function Reading({ area, title, caption, value, direction }) {
  return (
    <article className={styles.reading} data-area={area}>
      <div className={styles.readingTitle}>
        <span className={styles.readingDot} aria-hidden="true" />
        <h3>{title}</h3>
      </div>
      <p className={styles.nodePower}><Power value={value} /></p>
      <p className={styles.nodeCaption} data-direction={direction}>{caption}</p>
    </article>
  );
}

function Pin({ area, label, active = false }) {
  return <span className={styles.pin} data-area={area} data-active={active}>{label}</span>;
}

export default function PlantFlow({ measurements, current, pvCandidate }) {
  const { pv_power_w: pv, load_power_w: home, grid_import_w: imported, grid_export_w: exported } = measurements;
  const hasGrid = Number.isFinite(imported) && Number.isFinite(exported);
  const importing = hasGrid && imported > 0 && exported === 0;
  const exporting = hasGrid && exported > 0 && imported === 0;
  const atZero = hasGrid && imported === 0 && exported === 0;
  const gridLabel = importing ? "Prelievo dalla rete" : exporting ? "Immissione in rete"
    : atZero ? "Nessuno scambio" : "Verso non disponibile";
  const gridPower = importing ? imported : exporting ? exported : atZero ? 0 : null;

  return (
    <div className={styles.plant} aria-label="Schema dell’impianto">
      <figure className={styles.scene}>
        <Image src="/energy-home.webp" alt="Casa con pannelli solari, batteria domestica, Tesla alla colonnina e traliccio della rete elettrica"
          fill priority unoptimized sizes="(max-width: 700px) 94vw, 940px" />
        <div className={styles.pins} aria-hidden="true">
          <Pin area="solar" label="Pannelli" active={Boolean(current && pv > 0)} />
          <Pin area="home" label="Casa" active={Boolean(current && home > 0)} />
          <Pin area="grid" label={importing ? "↓ Rete" : exporting ? "↑ Rete" : "Rete"}
            active={Boolean(current && (importing || exporting))} />
          <Pin area="battery" label="Batteria" />
          <Pin area="tesla" label="Tesla" />
        </div>
      </figure>
      <div className={styles.readings} aria-label="Misure elettriche">
        <Reading area="solar" title="Fotovoltaico" value={pv}
          caption={pvCandidate ? "Produzione da validare" : "Produzione"} />
        <Reading area="home" title="Casa" value={home} caption="Consumo" />
        <Reading area="grid" title="Rete elettrica" value={gridPower} caption={gridLabel}
          direction={importing ? "import" : exporting ? "export" : "idle"} />
      </div>
      <div className={styles.devices} aria-label="Dispositivi dell’impianto">
        <div data-area="battery"><span className={styles.readingDot} aria-hidden="true" /><strong>Batteria</strong><span>Misura live non collegata</span></div>
        <div data-area="tesla"><span className={styles.readingDot} aria-hidden="true" /><strong>Tesla</strong><span>Telemetria non collegata</span></div>
      </div>
    </div>
  );
}
