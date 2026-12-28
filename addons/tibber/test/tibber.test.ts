import { createTestDeviceContext, FakeClock, flushPromises } from "@voltgate/sdk/testing";
import type { DeviceHandle } from "@voltgate/sdk/worker";
import { afterEach, describe, expect, it } from "vitest";
import { FRAME_RETRY_MS } from "../src/bridge.js";
import { BACKOFF_MAX_MS, liveConnectionOf, nextBackoff, SILENCE_MS } from "../src/live.js";
import { localHour, nextPollMs, parsePrices, selectHome, type TibberHome } from "../src/prices.js";
import {
  measuredAt,
  meterOfLive,
  pulseCloudDevice,
  pulseLocalDevice,
  REPEAT_WARN_MS,
} from "../src/pulse.js";
import { tariffDevice } from "../src/tariff.js";
import {
  startFakeBridge,
  startFakeTibber,
  type FakeBridge,
  type FakePrice,
  type FakeTibber,
} from "./fake-tibber.js";

const HOUR = 3_600_000;
const QUARTER = 900_000;
const fakes: { close(): Promise<void> }[] = [];
const handles: DeviceHandle[] = [];

type Ctx = ReturnType<typeof createTestDeviceContext>;

/** Zeilen einer Meldung */
function linesOf(ctx: Ctx, msg: string): string[] {
  return ctx.lines.filter((line) => line.includes(`msg="${msg}"`));
}

afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.stop?.();
  for (const fake of fakes.splice(0)) await fake.close();
});

/** Viertelstunden eines Tages in Europe/Berlin; `dstShift` ms nach Mitternacht ändert sich der Offset */
function berlinDay(
  date: string,
  offsets: [string, string],
  switchAt: number | null,
  slots: number,
) {
  const midnight = Date.parse(`${date}T00:00:00${offsets[0]}`);
  return Array.from({ length: slots }, (_, i): FakePrice => {
    const ts = midnight + i * QUARTER;
    const offset = switchAt !== null && i * QUARTER >= switchAt ? offsets[1] : offsets[0];
    const hours = Number(offset.slice(0, 3));
    const local = new Date(ts + hours * HOUR).toISOString().slice(0, 19);
    return { total: 0.25 + i / 10_000, startsAt: `${local}${offset}`, currency: "EUR" };
  });
}

function home(today: FakePrice[], tomorrow: FakePrice[] = []): TibberHome {
  const priceInfo = { today, tomorrow };
  return { id: "home-1", timeZone: "Europe/Berlin", currentSubscription: { priceInfo } };
}

/** Wartet (echte Zeit), bis die Bedingung gilt */
async function until(condition: () => boolean, ms = 3000) {
  const end = performance.now() + ms;
  while (!condition()) {
    if (performance.now() > end) throw new Error("timeout waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await flushPromises();
  }
}

describe("Tibber: Preise", () => {
  it("liest 96 Viertelstunden in ct/kWh", () => {
    const today = berlinDay("2026-12-14", ["+01:00", "+01:00"], null, 96);
    const prices = parsePrices(home(today));
    expect(prices.slots).toHaveLength(96);
    expect(prices.slots[0]).toEqual({
      start: Date.parse("2026-12-14T00:00:00+01:00"),
      end: Date.parse("2026-12-14T00:15:00+01:00"),
      price: 25,
    });
    expect(prices.slots[95].end).toBe(Date.parse("2026-12-15T00:00:00+01:00"));
    expect(prices).toMatchObject({ currency: "EUR", hasTomorrow: false });
  });

  it("ergibt 92 bzw. 100 Slots an Tagen mit Zeitumstellung, lückenlos", () => {
    const spring = berlinDay("2027-03-28", ["+01:00", "+02:00"], 2 * HOUR, 92);
    const autumn = berlinDay("2026-10-25", ["+02:00", "+01:00"], 3 * HOUR, 100);
    for (const [day, count, end] of [
      [spring, 92, "2027-03-29T00:00:00+02:00"],
      [autumn, 100, "2026-10-26T00:00:00+01:00"],
    ] as const) {
      const { slots } = parsePrices(home(day));
      expect(slots).toHaveLength(count);
      expect(slots.every((slot, i) => i === 0 || slot.start === slots[i - 1].end)).toBe(true);
      expect(slots.at(-1)!.end).toBe(Date.parse(end));
    }
  });

  it("wählt das Zuhause und meldet fehlende", () => {
    const homes = [{ id: "a", currentSubscription: null }, home([])];
    expect(selectHome(homes).id).toBe("home-1");
    expect(() => selectHome(homes, "x")).toThrow("Configured home not found");
  });

  it("lässt für eine fehlende Viertelstunde eine Lücke; der Preis davor gilt 15 min", () => {
    const today = berlinDay("2026-12-14", ["+01:00", "+01:00"], null, 96);
    const missing = today.filter((_, i) => i !== 40);
    const { slots } = parsePrices(home(missing));
    expect(slots).toHaveLength(95);
    expect(slots.every((slot) => slot.end - slot.start === QUARTER)).toBe(true);
    expect(slots[40].start - slots[39].end).toBe(QUARTER);
    // Ein Eintrag ohne Preis ist ebenfalls eine Lücke
    const unpriced = today.map((entry, i) => (i === 40 ? { ...entry, total: null } : entry));
    expect(parsePrices(home(unpriced as FakePrice[])).slots).toEqual(slots);
  });

  it("Stundenpreise ergeben Slots von 1 h, ein einzelner Eintrag 15 min", () => {
    const quarters = berlinDay("2026-12-14", ["+01:00", "+01:00"], null, 96);
    const hourly = quarters.filter((_, i) => i % 4 === 0);
    const lengths = (day: FakePrice[]) =>
      parsePrices(home(day)).slots.map((slot) => slot.end - slot.start);
    expect(lengths(hourly)).toEqual(Array.from({ length: 24 }, () => HOUR));
    expect(lengths(hourly.slice(0, 1))).toEqual([QUARTER]);
  });

  it("fragt stündlich, ab 13 Uhr bis zu den Preisen für morgen alle 15 min", () => {
    const at = (iso: string) => Date.parse(iso);
    const tz = { timeZone: "Europe/Berlin" };
    expect(localHour(at("2026-12-14T12:30:00Z"), "Europe/Berlin")).toBe(13);
    expect(nextPollMs(at("2026-12-14T11:59:00Z"), { ...tz, hasTomorrow: false })).toBe(HOUR);
    expect(nextPollMs(at("2026-12-14T12:00:00Z"), { ...tz, hasTomorrow: false })).toBe(QUARTER);
    expect(nextPollMs(at("2026-12-14T12:00:00Z"), { ...tz, hasTomorrow: true })).toBe(HOUR);
  });

  it("meldet die Preise des Fakes als tariff.prices@1 und fragt erneut ab", async () => {
    const today = berlinDay("2026-01-01", ["+01:00", "+01:00"], null, 96);
    const fake = await startFakeTibber({ today });
    fakes.push(fake);
    const clock = new FakeClock(Date.parse("2026-01-01T13:00:00+01:00"));
    const ctx = createTestDeviceContext({ clock });
    const handle = tariffDevice(ctx, { token: "secret-token", apiUrl: fake.url });
    handles.push(handle);
    await handle.start?.();
    await until(() => ctx.statuses.length === 1);
    expect(ctx.latest("tariff.prices@1")).toMatchObject({ currency: "EUR" });
    expect((ctx.latest("tariff.prices@1").slots as unknown[]).length).toBe(96);
    clock.advance(QUARTER);
    await until(() => fake.state.queries.length === 2);
    expect(await handle.test?.()).toMatchObject({
      ok: true,
      message: { key: "tibber.test.prices" },
    });
  });

  it("meldet ein ungültiges Token", async () => {
    const fake = await startFakeTibber();
    fakes.push(fake);
    const handle = tariffDevice(createTestDeviceContext(), { token: "falsch", apiUrl: fake.url });
    expect(await handle.test?.()).toMatchObject({
      ok: false,
      message: { key: "tibber.test.auth" },
    });
  });
});

describe("Tibber Pulse (Cloud)", () => {
  async function cloud(fake: FakeTibber, clock: FakeClock, id: string) {
    const ctx = createTestDeviceContext({ id, clock });
    const handle = pulseCloudDevice(ctx, { token: fake.state.token, apiUrl: fake.url });
    handles.push(handle);
    await handle.start?.();
    return ctx;
  }

  it("bildet liveMeasurement auf meter.power@1 ab (Bezug positiv, kWh → Wh)", () => {
    const live = { power: 0, powerProduction: 1200, lastMeterConsumption: 1234.5 };
    expect(
      meterOfLive({ ...live, lastMeterProduction: 99, currentL1: 1, currentL2: 2, currentL3: 3 }),
    ).toEqual({
      power: -1200,
      energyImport: 1_234_500,
      energyExport: 99_000,
      currents: [1, 2, 3],
    });
    expect(meterOfLive({ power: 500, currentL1: null })).toEqual({ power: 500 });
  });

  it("verdoppelt den Backoff von 30 s bis 10 min", () => {
    const steps: number[] = [];
    let current: number | null = null;
    for (let i = 0; i < 7; i++) steps.push((current = nextBackoff(current)));
    expect(steps.map((ms) => ms / 1000)).toEqual([30, 60, 120, 240, 480, 600, 600]);
    expect(BACKOFF_MAX_MS).toBe(600_000);
  });

  it("teilt eine Verbindung pro Token zwischen allen Geräten", async () => {
    const fake = await startFakeTibber();
    fakes.push(fake);
    const clock = new FakeClock();
    const first = await cloud(fake, clock, "pulse-a");
    const second = await cloud(fake, clock, "pulse-b");
    await until(() => fake.subscriptions().length === 2);
    expect(fake.sockets()).toBe(1);
    expect(fake.state.inits).toBe(1);
    fake.push({ power: 850, powerProduction: 0, lastMeterConsumption: 10 });
    await until(() => first.published.length === 1 && second.published.length === 1);
    expect(second.latest("meter.power@1")).toEqual({ power: 850, energyImport: 10_000 });
    await handles.shift()?.stop?.();
    await until(() => fake.subscriptions().length === 1);
    expect(fake.sockets()).toBe(1);
    await handles.shift()?.stop?.();
    await until(() => fake.sockets() === 0);
    expect(liveConnectionOf(fake.state.token, fake.url)).toBeUndefined();
  });

  it("verbindet nach „Too many initialisation requests“ erst nach dem Backoff neu", async () => {
    const fake = await startFakeTibber({ rejectInit: 4429 });
    fakes.push(fake);
    const clock = new FakeClock();
    const ctx = await cloud(fake, clock, "pulse");
    await until(() => ctx.statuses.length > 0);
    expect(ctx.statuses[0]?.message).toMatch(/Too many initialisation requests/);
    const connection = liveConnectionOf(fake.state.token, fake.url)!;
    expect(connection.connects).toBe(1);
    clock.advance(29_000);
    await flushPromises();
    expect(connection.connects).toBe(1);
    fake.state.rejectInit = null;
    clock.advance(1_000);
    await until(() => fake.subscriptions().length === 1);
    expect(connection.connects).toBe(2);
    fake.push({ power: 100 });
    await until(() => ctx.statuses.at(-1)?.state === "ok");
  });

  it("meldet den Zeitpunkt aus timestamp, ohne oder bei ungültigem timestamp die Uhr", async () => {
    const fake = await startFakeTibber();
    fakes.push(fake);
    const clock = new FakeClock();
    const ctx = await cloud(fake, clock, "pulse");
    await until(() => fake.subscriptions().length === 1);
    const late = clock.now() - 40_000;
    fake.push({ power: 100, timestamp: new Date(late).toISOString() });
    fake.push({ power: 200 });
    fake.push({ power: 300, timestamp: "gestern" });
    await until(() => ctx.published.length === 3);
    expect(ctx.published.map((entry) => entry.ts)).toEqual([late, clock.now(), clock.now()]);
    expect(measuredAt({ power: 1, timestamp: "2026-12-22T10:00:00.000+01:00" })).toEqual({
      ts: Date.parse("2026-12-22T09:00:00.000Z"),
    });
  });

  it("meldet ein Zuhause ohne Pulse", async () => {
    const fake = await startFakeTibber({ pulse: false });
    fakes.push(fake);
    const ctx = await cloud(fake, new FakeClock(), "pulse");
    await until(() => ctx.statuses.length > 0);
    expect(ctx.statuses[0]?.message).toMatch(/realTimeConsumptionEnabled is off/);
  });
});

describe("Tibber: Home-ID bleibt geheim", () => {
  const HOME = "96a14971-525a-4420-aae9-e5aedaa129ff";

  async function failing(
    type: "prices" | "live",
    init: Parameters<typeof startFakeTibber>[0],
    homeId = HOME,
  ) {
    const fake = await startFakeTibber({ homeId: HOME, ...init });
    fakes.push(fake);
    const ctx = createTestDeviceContext({ id: type, clock: new FakeClock() });
    const create = type === "prices" ? tariffDevice : pulseCloudDevice;
    const handle = create(ctx, { token: fake.state.token, apiUrl: fake.url, homeId });
    handles.push(handle);
    await handle.start?.();
    await until(() => ctx.statuses.some((status) => status.state === "error"));
    return ctx;
  }

  const other = HOME.replace("96a1", "0000");
  const error = `Home ${HOME} is not available`;

  it.each([
    ["prices", "unbekanntes Zuhause", {}, other, "Configured home not found"],
    ["prices", "ohne Preise", { withoutPrices: true }, HOME, "Home has no price information"],
    ["prices", "API-Fehler", { apiError: error }, HOME, "Tibber: Home … is not available"],
    ["live", "unbekanntes Zuhause", {}, other, "Configured home not found"],
    [
      ...(["live", "ohne Pulse", { pulse: false }, HOME] as const),
      "realTimeConsumptionEnabled is off for this home",
    ],
    ["live", "API-Fehler", { apiError: error }, HOME, "Tibber: Home … is not available"],
    [
      ...(["live", "Abo abgelehnt"] as const),
      { subscribeError: [{ message: error, extensions: { homeId: HOME } }] },
      ...([HOME, "Subscription failed: Home … is not available"] as const),
    ],
    [
      ...(["live", "Abo abgelehnt ohne Text", { subscribeError: { homeId: HOME } }, HOME] as const),
      "Subscription failed: no message",
    ],
  ] as const)("%s, %s", async (type, _name, init, homeId, message) => {
    const ctx = await failing(type, init, homeId);
    const texts = [...ctx.statuses.map((status) => status.message ?? ""), ...ctx.lines].join("\n");
    expect(texts).toContain(message);
    expect(texts).not.toContain(HOME);
    expect(texts).not.toContain(other);
  });
});

describe("Tibber Pulse (lokal)", () => {
  async function local(
    bridge: FakeBridge,
    password = bridge.state.password,
    clock = new FakeClock(),
  ) {
    const ctx = createTestDeviceContext({ id: "pulse-local", clock });
    const config = { host: bridge.host, port: bridge.port, password };
    const handle = pulseLocalDevice(ctx, config);
    handles.push(handle);
    return { ctx, handle };
  }

  it("liest Bezug, Einspeisung und Leistung aus SML", async () => {
    const bridge = await startFakeBridge({ power: -350.25 });
    fakes.push(bridge);
    const { ctx, handle } = await local(bridge);
    await handle.start?.();
    await until(() => ctx.statuses.length === 1);
    expect(ctx.latest("meter.power@1")).toEqual({
      power: -350.25,
      energyImport: 12_345_678.9,
      energyExport: 1_234.5,
    });
    expect(bridge.state.requests).toEqual(["/data.json?node_id=1"]);
  });

  /**
   * Wartet, bis der zweite Leseversuch seinen Timer gestellt hat (`timers` = Intervall des Pollers
   * plus Pause; ohne Poller nur die Pause), und lässt die Pause ablaufen
   */
  async function passRetry(clock: FakeClock, timers: number) {
    await until(() => clock.pending === timers);
    clock.advance(FRAME_RETRY_MS);
  }

  /** Startet die Abfrage mit einer frischen Uhr; der Status kommt ohne Vorstellen der Uhr */
  async function failsAtOnce(bridge: FakeBridge, password?: string) {
    const clock = new FakeClock();
    const { ctx, handle } = await local(bridge, password, clock);
    await handle.start?.();
    await until(() => ctx.statuses.length === 1);
    expect(clock.pending).toBe(1);
    expect(linesOf(ctx, "tibber sml retry")).toEqual([]);
    return ctx.statuses[0];
  }

  it("verwirft Pakete mit falscher CRC und meldet nach dem zweiten Versuch einen Fehler", async () => {
    const bridge = await startFakeBridge({ corrupt: true });
    fakes.push(bridge);
    const clock = new FakeClock();
    const { ctx, handle } = await local(bridge, undefined, clock);
    await handle.start?.();
    await passRetry(clock, 2);
    await until(() => ctx.statuses.length === 1);
    expect(ctx.statuses[0]).toMatchObject({
      state: "error",
      message: "No valid SML frame (CRC errors: 1)",
    });
    expect(ctx.published).toEqual([]);
    expect(bridge.state.requests).toHaveLength(2);
    expect(linesOf(ctx, "tibber sml retry")).toEqual([
      'level=debug msg="tibber sml retry" result=failed crcErrors=1',
    ]);
  });

  it("liest nach einem unvollständigen Rahmen ein zweites Mal", async () => {
    const bridge = await startFakeBridge({ truncated: 1 });
    fakes.push(bridge);
    const clock = new FakeClock();
    const { ctx, handle } = await local(bridge, undefined, clock);
    await handle.start?.();
    await passRetry(clock, 2);
    await until(() => ctx.statuses.length === 1);
    expect(ctx.statuses.map((status) => status.state)).toEqual(["ok"]);
    expect(ctx.latest("meter.power@1")).toMatchObject({ power: 420 });
    expect(bridge.state.requests).toHaveLength(2);
    expect(linesOf(ctx, "tibber sml retry")).toEqual([
      'level=debug msg="tibber sml retry" result=ok crcErrors=0',
    ]);
    expect(linesOf(ctx, "device poll failed")).toEqual([]);
    expect(ctx.lines.join("\n")).not.toContain(bridge.state.password);
  });

  it("meldet einen Fehler, wenn auch der zweite Versuch keinen Rahmen enthält", async () => {
    const bridge = await startFakeBridge({ truncated: 2 });
    fakes.push(bridge);
    const clock = new FakeClock();
    const { ctx, handle } = await local(bridge, undefined, clock);
    await handle.start?.();
    await passRetry(clock, 2);
    await until(() => ctx.statuses.length === 1);
    expect(ctx.statuses[0]).toMatchObject({
      state: "error",
      message: "No valid SML frame (CRC errors: 0)",
    });
    expect(ctx.published).toEqual([]);
    expect(bridge.state.requests).toHaveLength(2);
    expect(linesOf(ctx, "tibber sml retry")).toEqual([
      'level=debug msg="tibber sml retry" result=failed crcErrors=0',
    ]);
  });

  it("wiederholt Netz-, Passwort- und 404-Fehler und fehlende Leistung nicht", async () => {
    const offline = await startFakeBridge({ offline: true });
    fakes.push(offline);
    expect(await failsAtOnce(offline)).toMatchObject({ message: /has no data for node 1/ });
    expect(offline.state.requests).toHaveLength(2);
    const bridge = await startFakeBridge({ truncated: 1 });
    fakes.push(bridge);
    expect(await failsAtOnce(bridge, "falsch")).toMatchObject({ message: /rejected the password/ });
    expect(bridge.state.requests).toHaveLength(1);
    const noPower = await startFakeBridge({ noPower: true });
    fakes.push(noPower);
    expect(await failsAtOnce(noPower)).toMatchObject({ message: /OBIS 16\.7\.0/ });
    expect(noPower.state.requests).toHaveLength(1);
    const closed = await startFakeBridge();
    await closed.close();
    expect(await failsAtOnce(closed)).toMatchObject({ message: /not reachable/ });
  });

  it("Verbindung testen liest nach einem unvollständigen Rahmen ein zweites Mal", async () => {
    const bridge = await startFakeBridge({ truncated: 1 });
    fakes.push(bridge);
    const clock = new FakeClock();
    const { handle } = await local(bridge, undefined, clock);
    const result = handle.test?.();
    await passRetry(clock, 1);
    expect(await result).toMatchObject({
      ok: true,
      message: { key: "tibber.test.bridge", params: { power: 420 } },
    });
    expect(bridge.state.requests).toHaveLength(2);
  });

  it("wechselt bei neuerer Firmware auf node_data.json und meldet falsche Passwörter", async () => {
    const bridge = await startFakeBridge({ nodeData: true });
    fakes.push(bridge);
    const { handle } = await local(bridge);
    expect(await handle.test?.()).toMatchObject({
      ok: true,
      message: { key: "tibber.test.bridge", params: { power: 420 } },
    });
    expect(bridge.state.requests).toEqual(["/data.json?node_id=1", "/node_data.json?node_id=1"]);
    const wrong = await local(bridge, "falsch");
    expect(await wrong.handle.test?.()).toMatchObject({
      ok: false,
      message: { key: "tibber.test.auth" },
    });
  });

  it("meldet einen Pulse ohne Daten mit Hinweis statt HTTP 404", async () => {
    const bridge = await startFakeBridge({ offline: true });
    fakes.push(bridge);
    const { ctx, handle } = await local(bridge);
    expect(await handle.test?.()).toEqual({
      ok: false,
      message: { key: "tibber.test.noNode", params: { node: 1 } },
    });
    expect(bridge.state.requests).toEqual(["/data.json?node_id=1", "/node_data.json?node_id=1"]);
    await handle.start?.();
    await until(() => ctx.statuses.length === 1);
    expect(ctx.statuses[0]).toMatchObject({
      state: "error",
      message: "Bridge has no data for node 1 – is the Pulse online?",
    });
  });

  /** Nächste Abfrage im Takt (2 s) und warten, bis sie fertig ist */
  async function nextPoll(ctx: ReturnType<typeof createTestDeviceContext>, clock: FakeClock) {
    const count = ctx.statuses.length + 1;
    clock.advance(2000);
    await until(() => ctx.statuses.length === count);
  }

  it("meldet ein wiederholtes Telegramm nicht erneut, ein neues wieder", async () => {
    const bridge = await startFakeBridge({ frozen: true });
    fakes.push(bridge);
    const clock = new FakeClock();
    const { ctx, handle } = await local(bridge, undefined, clock);
    await handle.start?.();
    await until(() => ctx.statuses.length === 1);
    await nextPoll(ctx, clock);
    expect(ctx.published).toHaveLength(1);
    expect(ctx.statuses.map((status) => status.state)).toEqual(["ok", "ok"]);
    bridge.state.frozen = false;
    await nextPoll(ctx, clock);
    expect(ctx.published).toHaveLength(2);
  });

  it("warnt einmal nach 30 s Wiederholung und meldet einmal das Ende", async () => {
    const bridge = await startFakeBridge({ frozen: true });
    fakes.push(bridge);
    const clock = new FakeClock();
    const { ctx, handle } = await local(bridge, undefined, clock);
    await handle.start?.();
    await until(() => ctx.statuses.length === 1);
    const warnings = () => ctx.lines.filter((line) => line.includes("repeats telegram"));
    for (let ms = 2000; ms < REPEAT_WARN_MS; ms += 2000) await nextPoll(ctx, clock);
    expect(warnings()).toEqual([]);
    for (let i = 0; i < 5; i++) await nextPoll(ctx, clock);
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toContain("seconds=30");
    expect(ctx.published).toHaveLength(1);
    bridge.state.frozen = false;
    await nextPoll(ctx, clock);
    await nextPoll(ctx, clock);
    expect(ctx.lines.filter((line) => line.includes("telegrams resumed"))).toHaveLength(1);
    expect(linesOf(ctx, "tibber bridge telegrams resumed")[0]).toMatch(
      /^level=info msg="tibber bridge telegrams resumed" seconds=\d+ failures=\d+$/,
    );
    expect(ctx.published).toHaveLength(3);
  });

  it("loggt Pfad und CRC-Fehler der Bridge nur beim Wechsel", async () => {
    const bridge = await startFakeBridge({ nodeData: true });
    fakes.push(bridge);
    const clock = new FakeClock();
    const { ctx, handle } = await local(bridge, undefined, clock);
    await handle.start?.();
    await until(() => ctx.statuses.length === 1);
    await nextPoll(ctx, clock);
    bridge.state.brokenFirst = true;
    await nextPoll(ctx, clock);
    await nextPoll(ctx, clock);
    bridge.state.brokenFirst = false;
    await nextPoll(ctx, clock);
    expect(linesOf(ctx, "tibber bridge path")).toEqual([
      'level=debug msg="tibber bridge path" path=/node_data.json',
    ]);
    expect(linesOf(ctx, "tibber sml crc errors")).toEqual([
      'level=debug msg="tibber sml crc errors" crcErrors=0',
      'level=debug msg="tibber sml crc errors" crcErrors=1',
      'level=debug msg="tibber sml crc errors" crcErrors=0',
    ]);
    expect(ctx.lines.join("\n")).not.toContain(bridge.state.password);
  });
});

describe("Tibber: Debug-Log", () => {
  it("loggt Aufbau, Abo, Stille und Verzug der Live-Verbindung ohne Token und Home-ID", async () => {
    const fake = await startFakeTibber();
    fakes.push(fake);
    const clock = new FakeClock();
    const ctx = createTestDeviceContext({ id: "pulse", clock });
    const handle = pulseCloudDevice(ctx, { token: fake.state.token, apiUrl: fake.url });
    handles.push(handle);
    await handle.start?.();
    await until(() => fake.subscriptions().length === 1);
    fake.push({ power: 1, timestamp: new Date(clock.now() - 40_000).toISOString() });
    fake.push({ power: 2, timestamp: new Date(clock.now()).toISOString() });
    fake.push({ power: 3, timestamp: new Date(clock.now()).toISOString() });
    await until(() => ctx.published.length === 3);
    clock.advance(SILENCE_MS);
    await until(() => linesOf(ctx, "tibber live connection failed").length === 1);
    expect(linesOf(ctx, "tibber live connecting")).toEqual([
      'level=debug msg="tibber live connecting" connects=1',
    ]);
    expect(linesOf(ctx, "tibber live subscribed")).toEqual([
      'level=debug msg="tibber live subscribed" listeners=1',
    ]);
    expect(linesOf(ctx, "tibber live delay")).toEqual([
      'level=debug msg="tibber live delay" delayed=true lagMs=40000',
      'level=debug msg="tibber live delay" delayed=false lagMs=0',
    ]);
    expect(linesOf(ctx, "tibber live silent")).toEqual([
      'level=debug msg="tibber live silent" seconds=90',
    ]);
    const log = ctx.lines.join("\n");
    expect(log).not.toContain(fake.state.token);
    expect(log).not.toContain(fake.state.homeId);
  });

  it("loggt geladene Preise nur bei neuen Preisen und das Ende eines Fehlers", async () => {
    const today = berlinDay("2026-01-01", ["+01:00", "+01:00"], null, 96);
    const fake = await startFakeTibber({ today });
    fakes.push(fake);
    const clock = new FakeClock(Date.parse("2026-01-01T10:00:00+01:00"));
    const ctx = createTestDeviceContext({ clock });
    const handle = tariffDevice(ctx, { token: "secret-token", apiUrl: fake.url });
    handles.push(handle);
    await handle.start?.();
    await until(() => ctx.statuses.length === 1);
    clock.advance(HOUR);
    await until(() => ctx.statuses.length === 2);
    fake.state.token = "rotated";
    clock.advance(HOUR);
    await until(() => ctx.statuses.length === 3);
    fake.state.token = "secret-token";
    clock.advance(5 * 60_000);
    await until(() => ctx.statuses.length === 4);
    expect(ctx.statuses.map((status) => status.state)).toEqual(["ok", "ok", "error", "ok"]);
    expect(linesOf(ctx, "tibber prices loaded")).toEqual([
      'level=debug msg="tibber prices loaded" slots=96 hasTomorrow=false nextPoll=2026-01-01T10:00:00.000Z',
    ]);
    expect(linesOf(ctx, "tibber prices failed")).toHaveLength(1);
    expect(linesOf(ctx, "tibber prices failed")[0]).toMatch(/^level=warn /);
    expect(linesOf(ctx, "tibber prices available again")).toEqual([
      'level=info msg="tibber prices available again" failures=1',
    ]);
    expect(ctx.lines.join("\n")).not.toContain("secret-token");
  });
});
