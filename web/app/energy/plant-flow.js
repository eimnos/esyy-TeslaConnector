import styles from "./energy.module.css";

const powerFormat = new Intl.NumberFormat("it-IT", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3
});

function Power({ value }) {
  if (!Number.isFinite(value)) return <span aria-label="Misura non disponibile">—</span>;
  return <>{powerFormat.format(value / 1000)} <span className={styles.unit}>kW</span></>;
}

function Node({ area, title, caption, value }) {
  return (
    <article className={styles.flowNode} data-area={area}>
      <span className={styles.nodeSymbol} aria-hidden="true" />
      <h3>{title}</h3>
      <p className={styles.nodePower}><Power value={value} /></p>
      <p className={styles.nodeCaption}>{caption}</p>
    </article>
  );
}

function Connector({ area, direction, current }) {
  return <div className={styles.connector} data-area={area} data-direction={direction}
    data-current={Boolean(current && direction !== "idle")} aria-hidden="true">
    <span />
  </div>;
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
      <Node area="solar" title="Fotovoltaico" value={pv}
        caption={pvCandidate ? "Produzione da validare" : "Produzione"} />
      <Node area="grid" title="Rete elettrica" caption={gridLabel} value={gridPower} />
      <Connector area="solar" direction={pv > 0 ? "down" : "idle"} current={current} />
      <Connector area="grid" direction={importing ? "down" : exporting ? "up" : "idle"} current={current} />
      <div className={styles.inverter}>
        <span className={styles.inverterMark} aria-hidden="true">∿</span>
        <div><h3>Inverter Afore</h3><p>AF6K-SLP</p></div>
      </div>
      <Connector area="home" direction={home > 0 ? "down" : "idle"} current={current} />
      <Node area="home" title="Casa" caption="Consumo" value={home} />
    </div>
  );
}
