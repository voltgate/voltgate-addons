// Gerätetyp `open-meteo-weather`: Wetter am Standort des Hauses alle 15 min als `weather@1`, mit
// Open-Meteo als Quelle (CC BY 4.0 verlangt die Angabe neben der Anzeige)
import {
  changeLog,
  polledDevice,
  type DeviceContext,
  type DeviceHandle,
  type TestResult,
} from "@voltgate/sdk/worker";
import { fetchCurrent, OPEN_METEO_URL, OpenMeteoError, type CurrentWeather } from "./client.js";
import { conditionOf } from "./conditions.js";

const REFRESH_MS = 15 * 60_000;
export const SOURCE = { source: "Open-Meteo", sourceUrl: "https://open-meteo.com/" };
const NO_LOCATION = "open-meteo.status.noLocation";

export type WeatherConfig = {
  /** Andere Adresse der API (eigener Server, Tests) */
  apiUrl?: string;
};

/** Werte von `weather@1`; ein unbekannter Code lässt `condition` weg */
export function weatherValues(current: CurrentWeather): Record<string, unknown> {
  const condition = conditionOf(current.weatherCode);
  return {
    ...{ temperature: current.temperature, cloudCover: current.cloudCover, isDay: current.isDay },
    ...(condition ? { condition } : {}),
    ...SOURCE,
  };
}

/** Aktuelles Wetter am Standort; ohne Breite und Länge der Fehler „Standort fehlt“ */
async function currentWeather(ctx: DeviceContext, config: WeatherConfig): Promise<CurrentWeather> {
  const { lat, lon } = await ctx.addon.location();
  if (lat === null || lon === null) throw new OpenMeteoError(NO_LOCATION);
  return fetchCurrent(config.apiUrl || OPEN_METEO_URL, lat, lon);
}

async function test(ctx: DeviceContext, config: WeatherConfig): Promise<TestResult> {
  try {
    const { temperature } = await currentWeather(ctx, config);
    return { ok: true, message: { key: "open-meteo.test.ok", params: { temperature } } };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    if (error === NO_LOCATION) return { ok: false, message: { key: NO_LOCATION } };
    return { ok: false, message: { key: "open-meteo.test.failed", params: { error } } };
  }
}

export function weatherDevice(ctx: DeviceContext, config: WeatherConfig): DeviceHandle {
  const changes = changeLog(ctx.logger);
  const poll = async () => {
    const current = await currentWeather(ctx, config);
    const code = current.weatherCode;
    // Code ohne Wetterlage (fehlt in `conditions.ts`): einmal je neuem Code
    if (code !== null && !conditionOf(code))
      changes.debug("open-meteo unknown weather code", { code }, { state: code });
    ctx.publish("weather@1", weatherValues(current));
  };
  return polledDevice(ctx, REFRESH_MS, poll, () => ({ test: () => test(ctx, config) }));
}
