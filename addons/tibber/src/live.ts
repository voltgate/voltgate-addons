// Tibber Pulse über die Cloud: `liveMeasurement` per WebSocket (`graphql-transport-ws`). Eine
// Verbindung je Token für alle Geräte; Neuverbindung mit Backoff 30 s … 10 min wie evcc
// `meter/tibber-pulse.go` (MIT). Tibber begrenzt Verbindungsaufbauten („Too many
// initialisation requests“, Close-Code 4429), deshalb nie schneller als der Backoff
import type { Clock, Logger, TimerHandle } from "@voltgate/sdk/worker";
import type { WebSocket as NodeWebSocket } from "undici-types";
import { TibberApi, TibberError, USER_AGENT, withoutIds } from "./api.js";

export const LIVE_HOMES_QUERY = `query LiveHomes {
  viewer {
    websocketSubscriptionUrl
    homes { id features { realTimeConsumptionEnabled } }
  }
}`;

const SUBSCRIPTION = `subscription Live($homeId: ID!) {
  liveMeasurement(homeId: $homeId) {
    timestamp power powerProduction lastMeterConsumption lastMeterProduction
    currentL1 currentL2 currentL3
  }
}`;

export const BACKOFF_MIN_MS = 30_000;
export const BACKOFF_MAX_MS = 10 * 60_000;
/** Ohne Nachricht so lange gilt die Verbindung als hängend */
export const SILENCE_MS = 90_000;
const PROTOCOL = "graphql-transport-ws";
/** WebSocket von Node (undici) mit `headers`; die DOM-Typen der Views kennen nur `protocols` */
const Socket = globalThis.WebSocket as unknown as typeof NodeWebSocket;

export interface LiveMeasurement {
  /** Zeitpunkt der Messung (ISO 8601 mit Offset) */
  timestamp?: string;
  power: number;
  powerProduction?: number | null;
  lastMeterConsumption?: number | null;
  lastMeterProduction?: number | null;
  currentL1?: number | null;
  currentL2?: number | null;
  currentL3?: number | null;
}

export interface LiveListener {
  /** Ohne `homeId` das erste Zuhause mit Pulse */
  homeId?: string;
  onData(measurement: LiveMeasurement): void;
  onError(message: string): void;
}

export interface LiveDeps {
  clock: Clock;
  logger: Logger;
  apiUrl?: string;
}

export interface LiveHomes {
  viewer: {
    websocketSubscriptionUrl: string | null;
    homes: { id: string; features: { realTimeConsumptionEnabled: boolean | null } | null }[];
  };
}

/** Nächste Wartezeit: verdoppeln, gedeckelt */
export function nextBackoff(current: number | null): number {
  return current === null ? BACKOFF_MIN_MS : Math.min(current * 2, BACKOFF_MAX_MS);
}

/** Wählt das Zuhause mit Pulse; Fehlertext (nie mit der Home-ID), wenn es keines gibt */
export function liveHome(homes: LiveHomes["viewer"]["homes"], homeId?: string): string | Error {
  const pulse = (home: LiveHomes["viewer"]["homes"][number]) =>
    home.features?.realTimeConsumptionEnabled === true;
  const home = homeId ? homes.find((each) => each.id === homeId) : homes.find(pulse);
  if (!home)
    return new Error(
      homeId
        ? "Configured home not found"
        : "No home with a Pulse (realTimeConsumptionEnabled is off)",
    );
  return pulse(home) ? home.id : new Error("realTimeConsumptionEnabled is off for this home");
}

export class LiveConnection {
  private readonly listeners = new Map<string, LiveListener>();
  private readonly api: TibberApi;
  private homes: LiveHomes["viewer"]["homes"] = [];
  private socket: NodeWebSocket | null = null;
  private timer: TimerHandle | null = null;
  private silence: TimerHandle | null = null;
  private backoff: number | null = null;
  private nextId = 0;
  private closed = false;
  /** Anzahl Verbindungsaufbauten (für Tests und Log) */
  connects = 0;

  constructor(
    private readonly token: string,
    private readonly deps: LiveDeps,
  ) {
    this.api = new TibberApi({ token, url: deps.apiUrl });
  }

  get size(): number {
    return this.listeners.size;
  }

  add(listener: LiveListener): () => void {
    const id = String(++this.nextId);
    this.listeners.set(id, listener);
    if (this.listeners.size === 1) void this.connect();
    else this.subscribeOne(id, listener);
    return () => this.remove(id);
  }

  close(): void {
    this.closed = true;
    this.timer?.cancel();
    this.silence?.cancel();
    this.socket?.close(1000, "done");
    this.socket = null;
  }

  private remove(id: string): void {
    if (!this.listeners.delete(id)) return;
    this.send({ id, type: "complete" });
  }

  /** Fehlergrenze eines Verbindungsaufbaus: Fehler gehen an alle Geräte, dann Backoff */
  private async connect(): Promise<void> {
    if (this.closed) return;
    try {
      const { viewer } = await this.api.query<LiveHomes>(LIVE_HOMES_QUERY);
      if (!viewer.websocketSubscriptionUrl)
        throw new TibberError("api", "No websocketSubscriptionUrl (no Pulse?)");
      this.homes = viewer.homes;
      this.open(viewer.websocketSubscriptionUrl);
    } catch (err) {
      const unauthorized = err instanceof TibberError && err.kind === "auth";
      this.fail(err instanceof Error ? err.message : String(err), unauthorized);
    }
  }

  private open(url: string): void {
    this.connects++;
    // Nie URL, Token oder Home-ID loggen
    this.deps.logger.debug("tibber live connecting", { connects: this.connects });
    const headers = { "user-agent": USER_AGENT };
    const socket = new Socket(url, { protocols: [PROTOCOL], headers });
    this.socket = socket;
    socket.onopen = () => this.send({ type: "connection_init", payload: { token: this.token } });
    socket.onmessage = (event) => this.receive(String(event.data));
    socket.onclose = (event) => this.closedBy(socket, event.code, event.reason);
    this.watch();
  }

  private receive(text: string): void {
    this.watch();
    const message = parse(text);
    if (message.type === "connection_ack") {
      this.deps.logger.debug("tibber live subscribed", { listeners: this.listeners.size });
      return this.subscribeAll();
    }
    if (message.type === "ping") return this.send({ type: "pong" });
    const listener = typeof message.id === "string" ? this.listeners.get(message.id) : undefined;
    if (!listener) return;
    if (message.type === "next") return this.deliver(listener, message.payload);
    if (message.type === "error")
      listener.onError(`Subscription failed: ${messagesOf(message.payload)}`);
  }

  private deliver(listener: LiveListener, payload: unknown): void {
    const data = (payload as { data?: { liveMeasurement?: LiveMeasurement } } | null)?.data;
    const measurement = data?.liveMeasurement;
    if (!measurement || typeof measurement.power !== "number") return;
    this.backoff = null;
    listener.onData(measurement);
  }

  private subscribeAll(): void {
    for (const [id, listener] of this.listeners) this.subscribeOne(id, listener);
  }

  private subscribeOne(id: string, listener: LiveListener): void {
    if (this.socket?.readyState !== Socket.OPEN) return;
    const home = liveHome(this.homes, listener.homeId);
    if (home instanceof Error) return listener.onError(home.message);
    const payload = { query: SUBSCRIPTION, variables: { homeId: home } };
    this.send({ id, type: "subscribe", payload });
  }

  private closedBy(socket: NodeWebSocket, code: number, reason: string): void {
    if (socket !== this.socket) return;
    this.socket = null;
    this.silence?.cancel();
    const text =
      code === 4429 ? "Too many initialisation requests" : withoutIds(reason) || `code ${code}`;
    this.fail(`Tibber live connection closed (${text})`, code === 4401 || code === 4403);
  }

  /** Allen Geräten melden und neu verbinden; bei ungültigem Token nur mit Höchst-Backoff */
  private fail(message: string, unauthorized: boolean): void {
    for (const listener of this.listeners.values()) listener.onError(message);
    if (this.closed || this.listeners.size === 0) return;
    this.backoff = unauthorized ? BACKOFF_MAX_MS : nextBackoff(this.backoff);
    this.deps.logger.warn("tibber live connection failed", {
      error: message,
      retryMs: this.backoff,
    });
    this.timer = this.deps.clock.setTimeout(() => void this.connect(), this.backoff);
  }

  /** Wachhund: hängt die Verbindung, wird sie geschlossen (→ Backoff und neuer Aufbau) */
  private watch(): void {
    this.silence?.cancel();
    const socket = this.socket;
    this.silence = this.deps.clock.setTimeout(() => {
      this.deps.logger.debug("tibber live silent", { seconds: SILENCE_MS / 1000 });
      socket?.close(4000, "silence");
    }, SILENCE_MS);
  }

  private send(message: Record<string, unknown>): void {
    if (this.socket?.readyState === Socket.OPEN) this.socket.send(JSON.stringify(message));
  }
}

function parse(text: string): { type?: string; id?: unknown; payload?: unknown } {
  try {
    return JSON.parse(text) as { type?: string; id?: unknown; payload?: unknown };
  } catch {
    // Unlesbare Nachricht: wie eine unbekannte behandeln
    return {};
  }
}

/** Nur die `message`-Felder der GraphQL-Fehler; der Rest kann die Home-ID enthalten */
function messagesOf(payload: unknown): string {
  const errors: unknown[] = Array.isArray(payload) ? payload : [payload];
  const messages = errors.flatMap((error) => {
    const message = (error as { message?: unknown } | null | undefined)?.message;
    return typeof message === "string" ? [message] : [];
  });
  return withoutIds(messages.join("; ")) || "no message";
}

const shared = new Map<string, LiveConnection>();

/** Gerät an die gemeinsame Verbindung seines Tokens hängen; die letzte Abmeldung schließt sie */
export function subscribeLive(token: string, listener: LiveListener, deps: LiveDeps): () => void {
  const key = `${deps.apiUrl ?? ""}\u0000${token}`;
  let connection = shared.get(key);
  if (!connection) {
    connection = new LiveConnection(token, deps);
    shared.set(key, connection);
  }
  const remove = connection.add(listener);
  const current = connection;
  return () => {
    remove();
    if (current.size > 0) return;
    current.close();
    if (shared.get(key) === current) shared.delete(key);
  };
}

/** Für Tests: die Verbindung eines Tokens */
export function liveConnectionOf(token: string, apiUrl?: string): LiveConnection | undefined {
  return shared.get(`${apiUrl ?? ""}\u0000${token}`);
}
