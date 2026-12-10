import Link from "next/link";

export default function EnergyNav({ current }) {
  const links = [["energy","Energia","/energy","ϟ"],["charts","Grafici","/energy/grafici","⌁"],["balance","Bilancio","/energy/bilancio","▤"],["ems","EMS","/ems","⚙"]];
  return <nav className="energy-bottom-nav" aria-label="Menu ESYY Energy">
    {links.map(([key,label,href,icon])=><Link key={key} href={href} aria-current={current===key?"page":undefined}>
      <span aria-hidden="true">{icon}</span>{label}
    </Link>)}
  </nav>;
}
