import {
  createTestDeviceContext,
  createTestLogger,
  FakeClock,
  flushPromises,
} from "@voltgate/sdk/testing";
import type { DatapointEntry } from "@voltgate/sdk/schema";
import { afterEach, describe, expect, it } from "vitest";
import { estimateUrl, parseEstimate, type RateLimit } from "../src/api.js";
import { forecastOf } from "../src/card-model.js";
import { CACHE_PREFIX, KEEP_MS, planeDevice, type PlaneConfig } from "../src/plane.js";
import { DEFAULT_SPACING_MS, RequestScheduler } from "../src/scheduler.js";
import { startFakeForecastSolar, type FakeForecastSolar } from "./fake-forecast-solar.js";

const H = 3_600_000;
const NOW = Date.parse("2026-01-10T10:30:00+01:00");
const LOCATION = { lat: 52.52, lon: 13.405, timezone: "Europe/Berlin" };
const PERIODS = {
  "2026-01-10 11:00:00": 1000,
  "2026-01-10 12:00:00": 2000,
  "2026-01-11 12:00:00": 3000,
  "2026-01-12 12:00:00": 999,
};
const LIMIT: RateLimit = { period: 3600, limit: 12, remaining: 10, retryAt: null };
const PVGIS_TEXT = "No PVGIS database available for 52.52, 13.405 (776)";

const fakes: FakeForecastSolar[] = [];
const cleanups: (() => void)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const fake of fakes.splice(0)) await fake.close();
});

/** Wartet (echte Zeit), bis die Bedingung gilt */
async function until(condition: () => boolean, ms = 3000) {
  const end = performance.now() + ms;
  while (!condition()) {
    if (performance.now() > end) throw new Error("timeout");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function scheduler(clock: FakeClock) {
  const instance = new RequestScheduler(clock, createTestLogger().logger);
  cleanups.push(() => instance.stop());
  return instance;
}

/** Zeitpunkte aller Abfragen von `planes` Flächen über `hours` Stunden */
async function requestTimes(planes: number, hours: number, limit = LIMIT) {
  const clock = new FakeClock(NOW);
  const s = scheduler(clock);
  const times: { plane: number; ts: number }[] = [];
  for (let plane = 0; plane < planes; plane++) {
    s.add(`p${plane}`, async () => (times.push({ plane, ts: clock.now() }), limit));
  }
  await flushPromises();
  await clock.advanceAsync(hours * H);
  return times;
}

function maxPerHour(times: { ts: number }[]): number {
  return Math.max(...times.map((t) => times.filter((o) => o.ts >= t.ts && o.ts < t.ts + H).length));
}

/** Dachfläche; der Standort kommt wie im Core nur mit `permissions.location` (Standard: erteilt) */
async function plane(config: Partial<PlaneConfig>, location = LOCATION, granted = true) {
  const fake = await startFakeForecastSolar({ periods: PERIODS });
  fakes.push(fake);
  const clock = new FakeClock(NOW);
  const permissions = granted ? { location: "read" as const } : {};
  const ctx = createTestDeviceContext({ id: "sued", clock, location, permissions });
  const s = scheduler(clock);
  const handle = planeDevice(ctx, { kwp: 5, apiUrl: fake.url, ...config }, () => s);
  cleanups.push(() => void handle.stop?.());
  return { fake, ctx, clock, handle };
}

describe("Forecast.Solar: URL und Parser", () => {
  it("baut die URL ohne und mit Key", () => {
    const params = { lat: 52.520008, lon: 13.404954, declination: 30, azimuth: -90, kwp: 9.6 };
    expect(estimateUrl(params)).toBe("https://api.forecast.solar/estimate/52.52/13.405/30/-90/9.6");
    expect(estimateUrl({ ...params, apiKey: "abc" }, "http://fake/")).toBe(
      "http://fake/abc/estimate/52.52/13.405/30/-90/9.6",
    );
  });

  it("legt watt_hours_period auf Stundenslots für heute und morgen (Ortszeit)", () => {
    const body = {
      result: { watt_hours_period: PERIODS },
      message: { info: { timezone: "Europe/Berlin" } },
    };
    const { slots } = parseEstimate(body, NOW, "UTC");
    expect(slots).toHaveLength(48);
    expect(slots[0]?.start).toBe(Date.parse("2026-01-10T00:00:00+01:00"));
    const nonZero = slots.filter((slot) => slot.power > 0);
    expect(nonZero).toEqual([
      {
        start: Date.parse("2026-01-10T10:00:00+01:00"),
        end: Date.parse("2026-01-10T11:00:00+01:00"),
        power: 1000,
      },
      {
        start: Date.parse("2026-01-10T11:00:00+01:00"),
        end: Date.parse("2026-01-10T12:00:00+01:00"),
        power: 2000,
      },
      {
        start: Date.parse("2026-01-11T11:00:00+01:00"),
        end: Date.parse("2026-01-11T12:00:00+01:00"),
        power: 3000,
      },
    ]);
  });

  it("lehnt eine Antwort ohne Ergebnis ab", () => {
    expect(() => parseEstimate({ message: { text: "x" } }, NOW, "UTC")).toThrow(/no result/);
  });
});

describe("Forecast.Solar: Verteilung der Abfragen", () => {
  it("fragt 3 Flächen stündlich ab, höchstens 10 pro Stunde", async () => {
    const times = await requestTimes(3, 3);
    expect(maxPerHour(times)).toBeLessThanOrEqual(10);
    for (const p of [0, 1, 2])
      expect(times.filter((t) => t.plane === p).length).toBeGreaterThanOrEqual(3);
    const gaps = times.slice(1).map((t, i) => t.ts - (times[i]?.ts ?? 0));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(DEFAULT_SPACING_MS);
  });

  it("bleibt auch bei 12 Flächen bei höchstens 10 pro Stunde", async () => {
    const times = await requestTimes(12, 3);
    expect(maxPerHour(times)).toBeLessThanOrEqual(10);
    expect(new Set(times.map((t) => t.plane)).size).toBe(12);
  });

  it("ruht bei erschöpftem Limit einen Zeitraum lang", async () => {
    const times = await requestTimes(3, 0.98, { ...LIMIT, remaining: 0 });
    expect(times).toHaveLength(1);
    expect(await requestTimes(3, 1.02, { ...LIMIT, remaining: 0 })).toHaveLength(2);
  });

  it("nutzt ein höheres Limit (mit Key) für kürzere Abstände", async () => {
    const times = await requestTimes(12, 1, { ...LIMIT, limit: 62 });
    expect(times.length).toBeGreaterThan(10);
  });
});

describe("Forecast.Solar: Dachfläche", () => {
  it("meldet Slots und Rest für heute, Standort aus den System-Settings", async () => {
    const { fake, ctx, handle } = await plane({ declination: 35, azimuth: 10 });
    await handle.start?.();
    await until(() => ctx.published.length > 0);
    expect(fake.state.requests).toEqual(["/estimate/52.52/13.405/35/10/5"]);
    const values = ctx.latest("forecast.pv@1");
    expect(values.remainingToday).toBe(2500);
    expect((values.slots as unknown[]).length).toBe(48);
    expect(ctx.statuses.at(-1)).toEqual({ state: "ok", message: undefined });
  });

  it("nimmt lat/lon aus der Config und meldet ohne Standort einen Fehler", async () => {
    const own = await plane({ lat: 48.1, lon: 11.6 });
    await own.handle.start?.();
    await until(() => own.fake.state.requests.length > 0);
    expect(own.fake.state.requests[0]).toBe("/estimate/48.1/11.6/30/0/5");
    const none = await plane({}, { lat: null, lon: null, timezone: "Europe/Berlin" } as never);
    await none.handle.start?.();
    await until(() => none.ctx.statuses.length > 0);
    expect(none.ctx.statuses[0]?.message).toMatch(/No location/);
    expect(none.fake.state.requests).toEqual([]);
  });

  it("bekommt ohne Berechtigung keinen Standort des Hauses", async () => {
    const denied = await plane({}, LOCATION, false);
    await denied.handle.start?.();
    await until(() => denied.ctx.statuses.length > 0);
    expect(denied.ctx.statuses[0]?.message).toMatch(/No location/);
    expect(denied.fake.state.requests).toEqual([]);
  });

  it("meldet HTTP 429 als Fehler und pausiert bis retry-at", async () => {
    const { fake, ctx, clock, handle } = await plane({});
    fake.state.remaining = 0;
    await handle.start?.();
    await until(() => ctx.statuses.length > 0);
    expect(ctx.statuses[0]?.message).toMatch(/Rate limit/);
    fake.state.remaining = 12;
    await clock.advanceAsync(Date.parse(fake.state.retryAt) - NOW - 60_000);
    expect(fake.state.requests).toHaveLength(1);
    await clock.advanceAsync(2 * 60_000);
    await until(() => fake.state.requests.length === 2);
  });

  it("erkennt fehlende Daten von PVGIS (Code 601): eigener Testtext, Status mit Text der API ohne Koordinaten, neuer Versuch nach 15 min", async () => {
    const { fake, ctx, clock, handle } = await plane({ declination: 45, azimuth: -45 });
    fake.state.failure = { status: 400, code: 601, text: PVGIS_TEXT };
    expect(await handle.test?.()).toEqual({
      ok: false,
      message: {
        key: "forecast-solar.test.pvgis",
        params: { error: `Forecast.Solar: no PVGIS data, retrying (${PVGIS_TEXT})` },
      },
    });
    await handle.start?.();
    await until(() => ctx.statuses.length > 0);
    expect(ctx.statuses[0]).toEqual({
      state: "error",
      message:
        "Forecast.Solar: no PVGIS data, retrying (No PVGIS database available for …, … (776))",
    });
    delete fake.state.failure;
    await clock.advanceAsync(14 * 60_000);
    expect(fake.state.requests).toHaveLength(2);
    await clock.advanceAsync(2 * 60_000);
    await until(() => ctx.statuses.at(-1)?.state === "ok");
    expect(ctx.latest("forecast.pv@1").remainingToday).toBe(2250); // Abfrage um 10:45
  });

  it("erkennt PVGIS auch am Text und meldet andere Fehler wie bisher", async () => {
    const { fake, handle } = await plane({});
    fake.state.failure = { status: 500, code: 500, text: "No PVGIS data" };
    expect((await handle.test?.())?.message?.key).toBe("forecast-solar.test.pvgis");
    fake.state.failure = { status: 422, code: 422, text: "Invalid azimuth" };
    expect(await handle.test?.()).toEqual({
      ok: false,
      message: {
        key: "forecast-solar.test.failed",
        params: { error: "Forecast.Solar: Invalid azimuth" },
      },
    });
  });

  it("Testnachricht nennt Ort und Rest für heute", async () => {
    const { handle } = await plane({});
    const result = await handle.test?.();
    expect(result).toEqual({
      ok: true,
      message: { key: "forecast-solar.test.ok", params: { remaining: "2.5", place: "Berlin" } },
    });
  });
});

describe("Forecast.Solar: letzter Stand nach einem Neustart", () => {
  const KEY = `${CACHE_PREFIX}sued`;

  /** Dieselbe Fläche nach einem Neustart: neuer Scheduler, gleicher KV */
  function restart(ctx: ReturnType<typeof createTestDeviceContext>, config: PlaneConfig) {
    const s = scheduler(ctx.clock as FakeClock);
    const handle = planeDevice(ctx, config, () => s);
    cleanups.push(() => void handle.stop?.());
    return handle;
  }

  it("meldet den gespeicherten Stand sofort und fragt erst eine Stunde nach ihm neu ab", async () => {
    const { fake, ctx, clock, handle } = await plane({});
    await handle.start?.();
    await until(() => ctx.kvData.has(KEY));
    await handle.stop?.();
    await clock.advanceAsync(10 * 60_000);
    const published = ctx.published.length;
    const again = restart(ctx, { kwp: 5, apiUrl: fake.url });
    await again.start?.();
    expect(ctx.published.length).toBe(published + 1);
    expect(ctx.latest("forecast.pv@1").remainingToday).toBe(Math.round(2500 - 1000 / 6));
    await clock.advanceAsync(45 * 60_000);
    expect(fake.state.requests).toHaveLength(1);
    await clock.advanceAsync(10 * 60_000);
    await until(() => fake.state.requests.length === 2);
  });

  it("verwirft den Stand nach einer anderen Config oder nach mehr als drei Stunden", async () => {
    const { fake, ctx, clock, handle } = await plane({});
    await handle.start?.();
    await until(() => ctx.kvData.has(KEY));
    await handle.stop?.();
    const changed = restart(ctx, { kwp: 6, apiUrl: fake.url });
    await changed.start?.();
    await until(() => fake.state.requests.length === 2);
    expect(fake.state.requests[1]).toBe("/estimate/52.52/13.405/30/0/6");
    await until(() => (ctx.kvData.get(KEY) as { source: string }).source.endsWith("/6"));
    await changed.stop?.();
    await clock.advanceAsync(KEEP_MS + 60_000);
    const published = ctx.published.length;
    await restart(ctx, { kwp: 6, apiUrl: fake.url }).start?.();
    expect(ctx.published.length).toBe(published);
    await until(() => fake.state.requests.length >= 3);
  });

  it("speichert den Key der API nicht", async () => {
    const { ctx, handle } = await plane({ apiKey: "geheim" });
    await handle.start?.();
    await until(() => ctx.kvData.has(KEY));
    expect(JSON.stringify(ctx.kvData.get(KEY))).not.toContain("geheim");
  });
});

describe("Forecast.Solar: Summe über die Flächen (Karte)", () => {
  it("summiert die Slots und den Rest aller Flächen", () => {
    const entry = (device: string, key: string, value: unknown) =>
      ({
        device,
        capability: "forecast.pv@1",
        key,
        value,
        ts: 0,
        quality: "good",
      }) as DatapointEntry;
    const forecast = forecastOf([
      entry("sued", "slots", [{ start: 0, end: H, power: 1000 }]),
      entry("sued", "remainingToday", 3000),
      entry("west", "slots", [{ start: 0, end: H, power: 400 }]),
      entry("west", "remainingToday", 1000),
    ]);
    expect(forecast).toEqual({ slots: [{ start: 0, end: H, value: 1400 }], remainingToday: 4000 });
  });
});

describe("Forecast.Solar: Debug-Log", () => {
  const linesOf = (lines: string[], msg: string) =>
    lines.filter((line) => line.includes(`msg="${msg}"`));

  it("loggt jede Anfrage mit der Fläche und das Ratelimit nur beim Wechsel", async () => {
    const clock = new FakeClock(NOW);
    const { logger, lines } = createTestLogger();
    const s = new RequestScheduler(clock, logger);
    cleanups.push(() => s.stop());
    let limit = LIMIT;
    s.add("sued", async () => limit);
    s.add("west", async () => limit);
    await flushPromises();
    await clock.advanceAsync(2 * H);
    limit = { ...LIMIT, limit: 60, remaining: 50 };
    await clock.advanceAsync(H);
    expect(linesOf(lines, "forecast request").slice(0, 2)).toEqual([
      'level=debug msg="forecast request" plane=sued',
      'level=debug msg="forecast request" plane=west',
    ]);
    expect(linesOf(lines, "forecast rate limit")).toEqual([
      'level=debug msg="forecast rate limit" limit=12 remaining=10 period=3600 spacingMs=360000',
      'level=debug msg="forecast rate limit" limit=60 remaining=50 period=3600 spacingMs=62069',
    ]);
  });

  it("loggt geladene Prognose, Fehler und Ende ohne Key, Koordinaten und Ort, auch im Status", async () => {
    const { fake, ctx, clock, handle } = await plane({ apiKey: "geheim-key" });
    await handle.start?.();
    await until(() => ctx.published.length > 0);
    fake.state.failure = { status: 400, code: 601, text: PVGIS_TEXT };
    await clock.advanceAsync(H);
    await until(() => ctx.statuses.at(-1)?.state === "error");
    delete fake.state.failure;
    await clock.advanceAsync(16 * 60_000);
    await until(() => ctx.statuses.at(-1)?.state === "ok");
    expect(linesOf(ctx.lines, "forecast loaded")).toEqual([
      'level=debug msg="forecast loaded" slots=48',
      'level=debug msg="forecast loaded" slots=48',
    ]);
    expect(linesOf(ctx.lines, "forecast failed")).toHaveLength(1);
    expect(linesOf(ctx.lines, "forecast failed")[0]).toMatch(/^level=warn /);
    expect(linesOf(ctx.lines, "forecast reachable again")).toEqual([
      'level=info msg="forecast reachable again" failures=1',
    ]);
    // Den Statustext schreibt der Core bei jedem Wechsel ins Log
    const statuses = ctx.statuses.map((status) => status.message ?? "");
    const log = [...ctx.lines, ...statuses].join("\n");
    for (const secret of ["geheim-key", "52.52", "13.405", "Berlin"])
      expect(log).not.toContain(secret);
  });

  it("loggt übernommene und verworfene Stände", async () => {
    const { fake, ctx, clock, handle } = await plane({});
    await handle.start?.();
    await until(() => ctx.kvData.has(`${CACHE_PREFIX}sued`));
    await handle.stop?.();
    await clock.advanceAsync(23 * 60_000);
    const s = scheduler(clock);
    const again = planeDevice(ctx, { kwp: 5, apiUrl: fake.url }, () => s);
    cleanups.push(() => void again.stop?.());
    await again.start?.();
    await again.stop?.();
    const changed = planeDevice(ctx, { kwp: 6, apiUrl: fake.url }, () => s);
    cleanups.push(() => void changed.stop?.());
    await changed.start?.();
    expect(linesOf(ctx.lines, "forecast cache restored")).toEqual([
      'level=debug msg="forecast cache restored" ageMin=23',
    ]);
    expect(linesOf(ctx.lines, "forecast cache discarded")).toEqual([
      'level=debug msg="forecast cache discarded" reason=source',
    ]);
  });
});
