// Open-Meteo (`https://api.open-meteo.com`): aktuelles Wetter über
// `GET /v1/forecast?latitude&longitude&current=…`. Fehlertexte nennen nie die URL, weil sie die
// Koordinaten des Hauses enthält.
export const OPEN_METEO_URL = "https://api.open-meteo.com";
const TIMEOUT_MS = 10_000;
const CURRENT = "temperature_2m,weather_code,cloud_cover,is_day";

export interface CurrentWeather {
  temperature: number;
  weatherCode: number | null;
  cloudCover: number;
  isDay: boolean;
}

export class OpenMeteoError extends Error {
  override name = "OpenMeteoError";
}

/** Koordinaten auf 4 Stellen (~10 m), mehr braucht das Wetter nicht */
export function currentUrl(base: string, lat: number, lon: number): string {
  const query = new URLSearchParams({
    ...{ latitude: lat.toFixed(4), longitude: lon.toFixed(4) },
    ...{ current: CURRENT, timezone: "UTC" },
  });
  return `${base.replace(/\/+$/, "")}/v1/forecast?${query.toString()}`;
}

/** Fragt das aktuelle Wetter ab; wirft `OpenMeteoError` mit Status bzw. Art des Fehlers */
export async function fetchCurrent(
  base: string,
  lat: number,
  lon: number,
  timeoutMs = TIMEOUT_MS,
): Promise<CurrentWeather> {
  const response = await request(currentUrl(base, lat, lon), timeoutMs);
  if (!response.ok) throw new OpenMeteoError(`Open-Meteo: HTTP ${response.status}`);
  return parseCurrent(await response.json().catch(() => null));
}

async function request(url: string, timeoutMs: number): Promise<Response> {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const timeout = err instanceof Error && err.name === "TimeoutError";
    throw new OpenMeteoError(`Open-Meteo not reachable (${timeout ? "timeout" : "network"})`);
  }
}

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** `current` der Antwort; ohne Temperatur oder Bewölkung ist die Antwort unbrauchbar */
export function parseCurrent(body: unknown): CurrentWeather {
  const current = (body as { current?: Record<string, unknown> } | null)?.current;
  const temperature = current?.temperature_2m;
  const cloudCover = current?.cloud_cover;
  if (!isNumber(temperature) || !isNumber(cloudCover))
    throw new OpenMeteoError("Open-Meteo: no current weather");
  const code = current?.weather_code;
  return {
    temperature,
    weatherCode: isNumber(code) ? code : null,
    cloudCover: Math.min(100, Math.max(0, cloudCover)),
    isDay: current?.is_day === 1 || current?.is_day === true,
  };
}
