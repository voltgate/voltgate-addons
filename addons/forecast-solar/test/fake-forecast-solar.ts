// Fake für Forecast.Solar: `GET [/:key]/estimate/:lat/:lon/:dec/:az/:kwp` mit `watt_hours_period` in
// Ortszeit, `ratelimit` in jeder Antwort und HTTP 429, wenn das Limit erschöpft ist; `failure` liefert
// stattdessen einen Fehler wie bei fehlenden Daten von PVGIS (Code 601)
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeForecastState {
  /** Pfade aller Abfragen */
  requests: string[];
  timezone: string;
  /** Energie je Abschnitt (`YYYY-MM-DD HH:MM:SS` → Wh); Standard: Bogen von 08 bis 17 Uhr */
  periods: Record<string, number>;
  limit: number;
  remaining: number;
  /** `retry-at` der Antwort mit HTTP 429 */
  retryAt: string;
  /** Fehlerantwort statt Ergebnis (zählt wie eine Abfrage) */
  failure?: { status: number; code: number; text: string };
}

export interface FakeForecastSolar {
  url: string;
  state: FakeForecastState;
  close(): Promise<void>;
}

/** Abschnitte im Stundentakt für die Tage, `scale` × kWp skaliert */
export function dayPeriods(days: string[], scale = 1): Record<string, number> {
  const periods: Record<string, number> = {};
  for (const day of days) {
    for (let hour = 8; hour <= 17; hour++) {
      const wh = Math.round(Math.sin((Math.PI * (hour - 7)) / 11) * 1000 * scale);
      periods[`${day} ${String(hour).padStart(2, "0")}:00:00`] = hour === 8 ? 0 : wh;
    }
  }
  return periods;
}

export async function startFakeForecastSolar(
  init: Partial<FakeForecastState> = {},
): Promise<FakeForecastSolar> {
  const state: FakeForecastState = {
    ...{ requests: [], timezone: "Europe/Berlin", periods: {}, limit: 12, remaining: 12 },
    ...{ retryAt: "2026-01-10T13:00:00+01:00" },
    ...init,
  };
  const server = createServer((req, res) => {
    state.requests.push(req.url ?? "");
    const ok = state.remaining > 0;
    if (ok) state.remaining--;
    const ratelimit = { period: 3600, limit: state.limit, remaining: state.remaining };
    if (ok && state.failure) {
      const { status, code, text } = state.failure;
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ result: null, message: { code, type: "error", text, ratelimit } }));
      return;
    }
    const message = ok
      ? { code: 0, type: "success", text: "", info: info(state), ratelimit }
      : {
          code: 429,
          type: "error",
          text: "Rate limit for API calls reached.",
          ratelimit: { ...ratelimit, "retry-at": state.retryAt },
        };
    const result = ok ? { watt_hours_period: state.periods } : null;
    res.writeHead(ok ? 200 : 429, { "content-type": "application/json" });
    res.end(JSON.stringify({ result, message }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function info(state: FakeForecastState) {
  return { latitude: 52.52, longitude: 13.4, place: "Berlin", timezone: state.timezone };
}
