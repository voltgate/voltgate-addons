// Fakes für Tibber: GraphQL über HTTP (Preise, Homes, websocketSubscriptionUrl) und WebSocket nach
// `graphql-transport-ws` (liveMeasurement), dazu die Pulse-Bridge (HTTP mit SML, auch defekt)
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { smlFrame, type MeterValues } from "./sml-encode.js";

export interface FakePrice {
  total: number;
  startsAt: string;
  currency: string;
}

export interface FakeTibberState {
  token: string;
  homeId: string;
  pulse: boolean;
  today: FakePrice[];
  tomorrow: FakePrice[];
  /** GraphQL-Abfragen (Name der Operation) */
  queries: string[];
  /** Angenommene `connection_init` */
  inits: number;
  /** Close-Code, mit dem die nächsten `connection_init` abgelehnt werden (z. B. 4429) */
  rejectInit: number | null;
  /** Das Zuhause hat keinen Vertrag (`currentSubscription: null`) */
  withoutPrices: boolean;
  /** Jede Abfrage antwortet mit diesem GraphQL-Fehler */
  apiError: string | null;
  /** Jedes Abo antwortet mit `error` und diesem Payload */
  subscribeError: unknown;
}

export interface FakeTibber {
  url: string;
  state: FakeTibberState;
  /** Offene WebSocket-Verbindungen */
  sockets(): number;
  /** Aktive Abos (homeId je Abo) */
  subscriptions(): string[];
  push(measurement: Record<string, unknown>): void;
  close(): Promise<void>;
}

interface Subscriber {
  socket: WebSocket;
  id: string;
  homeId: string;
}

export async function startFakeTibber(init: Partial<FakeTibberState> = {}): Promise<FakeTibber> {
  const state: FakeTibberState = {
    ...{ token: "secret-token", homeId: "home-1", pulse: true, today: [], tomorrow: [] },
    ...{ queries: [], inits: 0, rejectInit: null },
    ...{ withoutPrices: false, apiError: null, subscribeError: null },
    ...init,
  };
  const subscribers: Subscriber[] = [];
  const server = createServer((req, res) => void graphql(state, port(), req, res));
  const wss = new WebSocketServer({
    server,
    path: "/subscriptions",
    handleProtocols: () => "graphql-transport-ws",
  });
  wss.on("connection", (socket) => live(state, subscribers, socket));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = () => (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port()}/v1-beta/gql`,
    state,
    sockets: () => wss.clients.size,
    subscriptions: () => subscribers.map((s) => s.homeId),
    push: (measurement) => {
      for (const { socket, id } of subscribers)
        socket.send(
          JSON.stringify({ id, type: "next", payload: { data: { liveMeasurement: measurement } } }),
        );
    },
    close: async () => {
      for (const client of wss.clients) client.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function graphql(
  state: FakeTibberState,
  port: number,
  req: IncomingMessage,
  res: ServerResponse,
) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const { query } = JSON.parse(Buffer.concat(chunks).toString()) as { query: string };
  const name = /(?:query|subscription)\s+(\w+)/.exec(query)?.[1] ?? "?";
  state.queries.push(name);
  if (req.headers.authorization !== `Bearer ${state.token}`)
    return json(res, 401, { errors: [{ message: "unauthorized" }] });
  if (state.apiError !== null)
    return json(res, 200, { data: null, errors: [{ message: state.apiError }] });
  if (name === "Prices")
    return json(res, 200, { data: { viewer: { homes: [pricesHome(state)] } } });
  const homes = [{ id: state.homeId, features: { realTimeConsumptionEnabled: state.pulse } }];
  const websocketSubscriptionUrl = `ws://127.0.0.1:${port}/subscriptions`;
  json(res, 200, { data: { viewer: { websocketSubscriptionUrl, homes } } });
}

function pricesHome(state: FakeTibberState) {
  const priceInfo = { today: state.today, tomorrow: state.tomorrow };
  const currentSubscription = state.withoutPrices ? null : { priceInfo };
  return { id: state.homeId, timeZone: "Europe/Berlin", currentSubscription };
}

function live(state: FakeTibberState, subscribers: Subscriber[], socket: WebSocket) {
  socket.on("message", (raw: Buffer) => {
    const message = JSON.parse(raw.toString()) as {
      type: string;
      id?: string;
      payload?: Record<string, unknown>;
    };
    if (message.type === "connection_init") {
      if (state.rejectInit !== null)
        return socket.close(state.rejectInit, "Too many initialisation requests");
      if ((message.payload as { token?: string }).token !== state.token)
        return socket.close(4403, "Forbidden");
      state.inits++;
      return socket.send(JSON.stringify({ type: "connection_ack" }));
    }
    if (message.type === "subscribe" && state.subscribeError !== null)
      return socket.send(
        JSON.stringify({ id: message.id, type: "error", payload: state.subscribeError }),
      );
    if (message.type === "subscribe") {
      const homeId = String((message.payload?.variables as { homeId?: string }).homeId);
      subscribers.push({ socket, id: message.id!, homeId });
    }
    if (message.type === "complete") {
      const index = subscribers.findIndex((s) => s.socket === socket && s.id === message.id);
      if (index >= 0) subscribers.splice(index, 1);
    }
  });
  socket.on("close", () => {
    for (let i = subscribers.length - 1; i >= 0; i--)
      if (subscribers[i].socket === socket) subscribers.splice(i, 1);
  });
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

export interface FakeBridgeState extends MeterValues {
  power: number;
  password: string;
  /** Mit `true` hat jeder Rahmen eine falsche CRC */
  corrupt: boolean;
  /** Mit `true` steht vor dem gültigen Rahmen einer mit falscher CRC */
  brokenFirst: boolean;
  /** Neuere Firmware: nur `/node_data.json` */
  nodeData: boolean;
  /** Pulse ohne Verbindung: jeder Pfad liefert 404 */
  offline: boolean;
  /** Hängender Lesekopf: jede Antwort ist byte-gleich (sonst zählt die Transaktions-ID hoch) */
  frozen: boolean;
  /** So viele folgende Antworten mit SML enden mitten im Rahmen (ohne Endsequenz, CRC-Fehler 0) */
  truncated: number;
  /** Mit `true` fehlt im Rahmen die Leistung (OBIS 16.7.0) */
  noPower: boolean;
  /** Ausgelieferte Telegramme */
  telegrams: number;
  requests: string[];
}

export interface FakeBridge {
  host: string;
  port: number;
  state: FakeBridgeState;
  close(): Promise<void>;
}

export async function startFakeBridge(init: Partial<FakeBridgeState> = {}): Promise<FakeBridge> {
  const state: FakeBridgeState = {
    ...{ password: "AD56-54BA", energyImport: 12_345_678.9, energyExport: 1_234.5, power: 420 },
    ...{ corrupt: false, brokenFirst: false, nodeData: false, offline: false, frozen: false },
    ...{ truncated: 0, noPower: false, telegrams: 0 },
    requests: [],
    ...init,
  };
  const server = createServer((req, res) => bridge(state, req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    ...{ host: "127.0.0.1", port, state },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function bridge(state: FakeBridgeState, req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://bridge");
  state.requests.push(`${url.pathname}${url.search}`);
  const expected = `Basic ${Buffer.from(`admin:${state.password}`).toString("base64")}`;
  if (req.headers.authorization !== expected) return void res.writeHead(401).end();
  const path = state.nodeData ? "/node_data.json" : "/data.json";
  if (state.offline || url.pathname !== path || url.searchParams.get("node_id") !== "1")
    return void res.writeHead(404).end();
  if (!state.frozen) state.telegrams++;
  res.writeHead(200, { "content-type": "application/octet-stream" });
  res.end(telegram(state));
}

/** SML-Antwort nach Zustand: falsche CRC, Rahmen davor mit falscher CRC, abgeschnitten */
function telegram(state: FakeBridgeState): Buffer {
  const { energyImport, energyExport, power } = state;
  const values = { energyImport, energyExport, ...(state.noPower ? {} : { power }) };
  const frame = smlFrame(values, state.telegrams);
  if (state.corrupt) frame[20] = frame[20] ^ 0xff;
  const broken = Uint8Array.from(frame);
  broken[20] = broken[20] ^ 0xff;
  const body = Buffer.concat(state.brokenFirst ? [broken, frame] : [frame]);
  if (state.truncated <= 0) return body;
  state.truncated--;
  return body.subarray(0, body.length - 10);
}
