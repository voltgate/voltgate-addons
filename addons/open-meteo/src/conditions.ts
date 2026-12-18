// WMO-Wettercodes von Open-Meteo (`weather_code`) → herstellerneutrale Wetterlage von `weather@1`
import type { WeatherCondition } from "@voltgate/sdk/schema";

const RANGES: readonly (readonly [number, number, WeatherCondition])[] = [
  [0, 0, "clear"],
  [1, 1, "mostly-clear"],
  [2, 2, "partly-cloudy"],
  [3, 3, "overcast"],
  [45, 45, "fog"],
  [48, 48, "fog"],
  [51, 57, "drizzle"],
  [61, 67, "rain"],
  [71, 77, "snow"],
  [80, 82, "showers"],
  [85, 86, "snow"],
  [95, 99, "thunderstorm"],
];

/** Wetterlage eines WMO-Codes; unbekannte Codes (z. B. 4 oder 44) ergeben `null` */
export function conditionOf(code: number | null): WeatherCondition | null {
  if (code === null || !Number.isInteger(code)) return null;
  const range = RANGES.find(([from, to]) => code >= from && code <= to);
  return range ? range[2] : null;
}
