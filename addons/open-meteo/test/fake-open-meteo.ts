// Fake für Open-Meteo: `GET /v1/forecast` mit `current`; Status, Antwort und Verzögerung einstellbar
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeOpenMeteoState {
  /** Pfade samt Query aller Abfragen */
  requests: string[];
  status: number;
  current: Record<string, unknown>;
  /** Antwort erst nach so vielen ms (für den Timeout) */
  delayMs: number;
}

export interface FakeOpenMeteo {
  url: string;
  state: FakeOpenMeteoState;
  close(): Promise<void>;
}

export const SUNNY = { temperature_2m: 16.6, weather_code: 0, cloud_cover: 3, is_day: 1 };

export async function startFakeOpenMeteo(
  init: Partial<FakeOpenMeteoState> = {},
): Promise<FakeOpenMeteo> {
  const state: FakeOpenMeteoState = {
    requests: [],
    status: 200,
    current: SUNNY,
    delayMs: 0,
    ...init,
  };
  const server = createServer((req, res) => {
    state.requests.push(req.url ?? "");
    const body = state.status === 200 ? { current: state.current } : { error: true };
    setTimeout(() => {
      res.writeHead(state.status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    }, state.delayMs);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    close: () => {
      server.closeAllConnections();
      return new Promise((done) => server.close(() => done()));
    },
  };
}
