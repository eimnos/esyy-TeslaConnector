const forecastUrl = "https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({
  latitude: "45.64",
  longitude: "11.75",
  current: "temperature_2m,is_day,weather_code",
  timeformat: "unixtime"
});

function condition(code) {
  if (code === 0) return { scene: "clear", label: "Sereno" };
  if (code === 1 || code === 2) return { scene: "partly", label: "Parzialmente nuvoloso" };
  if (code === 3) return { scene: "cloudy", label: "Coperto" };
  if (code === 45 || code === 48) return { scene: "fog", label: "Nebbia" };
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { scene: "snow", label: "Neve" };
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(code)) {
    return { scene: "rain", label: "Pioggia" };
  }
  if ([95, 96, 99].includes(code)) return { scene: "storm", label: "Temporale" };
  return { scene: "unknown", label: "Condizioni non disponibili" };
}

export async function GET() {
  try {
    const response = await fetch(forecastUrl, {
      next: { revalidate: 900 },
      signal: AbortSignal.timeout(4500)
    });
    if (!response.ok) throw new Error("Weather provider unavailable");
    const { current } = await response.json();
    if (!current || ![0, 1].includes(current.is_day) ||
        !Number.isInteger(current.weather_code) || !Number.isFinite(current.temperature_2m) ||
        !Number.isFinite(current.time) || Math.abs(Date.now() - current.time * 1000) > 5400000) {
      throw new Error("Invalid weather data");
    }
    return Response.json({
      place: "Fontaniva",
      phase: current.is_day ? "day" : "night",
      degrees: Math.round(current.temperature_2m),
      ...condition(current.weather_code)
    }, { headers: { "Cache-Control": "public, max-age=60, s-maxage=900, stale-while-revalidate=300" } });
  } catch {
    return Response.json({ place: "Fontaniva", available: false }, { status: 503 });
  }
}
