import { NextResponse } from "next/server";

const root = "https://www.mimit.gov.it/images/exportCSV/";
const veneto = new Set(["BL", "PD", "RO", "TV", "VE", "VI", "VR"]);

function csv(text) {
  const [stamp, header, ...rows] = text.trim().split(/\r?\n/);
  const date = stamp.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  if (!header || !date) throw new Error("Formato estrazione MIMIT");
  return { date, rows: rows.map(row => row.split("|")) };
}

export async function GET() {
  try {
    const [stations, prices] = await Promise.all(["anagrafica_impianti_attivi.csv", "prezzo_alle_8.csv"].map(async name => {
      const response = await fetch(root + name, { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error("Estrazione MIMIT indisponibile");
      return csv(await response.text());
    }));
    const regional = new Set(stations.rows.filter(row =>
      veneto.has(row[7]?.trim()) && row[3]?.trim().toLowerCase() !== "autostradale").map(row => row[0]));
    const values = new Map(prices.rows.flatMap(([id, fuel, amount, self]) => {
      const price = Number(amount?.replace(",", "."));
      return regional.has(id) && fuel?.trim().toLowerCase() === "gasolio" && self?.trim() === "1" &&
        price > 0 && price < 10 ? [[id, price]] : [];
    }));
    if (values.size < 10) throw new Error("Estrazione MIMIT incompleta");
    const price = [...values.values()].reduce((sum, value) => sum + value, 0) / values.size;
    return NextResponse.json({ date: prices.date, price: Math.round(price * 1000) / 1000, stations: values.size },
      { headers: { "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=21600" } });
  } catch {
    return NextResponse.json({ error: "Prezzo medio temporaneamente indisponibile" }, { status: 503 });
  }
}
