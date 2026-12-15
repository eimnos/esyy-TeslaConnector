"use client";

import { useState } from "react";
import styles from "./energy.module.css";
import { useRouter } from "next/navigation";
import Link from "next/link";

export default function EnergyNav({ current, actions, status }) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const [destination, setDestination] = useState(null);
  const links = [["energy","Energia","/energy","ϟ"],["charts","Grafici","/energy/grafici","⌁"],["balance","Bilancio","/energy/bilancio","▤"],["ems","EMS","/ems","⚙"]];
  return <nav className="energy-bottom-nav" aria-label="Menu ESYY Energy">
    {links.map(([key,label,href,icon])=><Link key={key} href={href} aria-current={current===key?"page":undefined}
      onNavigate={() => { if (key !== current) setDestination(key); }}>
      <span aria-hidden="true">{destination === key ? "…" : icon}</span>{label}
    </Link>)}
    {actions?.length > 0 && <div className={styles.moreNav}>
      <button type="button" className={styles.moreToggle} aria-expanded={expanded}
        aria-controls="energy-more-actions" onClick={() => setExpanded(open => !open)}>
        <span aria-hidden="true">⋯</span>Altro
      </button>
      <div id="energy-more-actions" className={styles.morePanel} hidden={!expanded && !status}>
        <button type="button" onClick={()=>{setExpanded(false); router.push("/energy/diagnostica");}}>Diagnostica</button>
        <button type="button" onClick={()=>{setExpanded(false); router.push("/energy/pc");}}>ESYY-PC</button>
        {actions.map(({ label, disabled, run }) => <button key={label} type="button" disabled={disabled}
          onClick={() => { setExpanded(false); run(); }}>{label}</button>)}
        {status && <p role="alert">{status}</p>}
      </div>
    </div>}
  </nav>;
}
