import { describe, expect, it } from "vitest";
import { chartPaths, xOf } from "../src/chart-paths.js";
import {
  actualOf,
  actualSlots,
  coverageOf,
  dayRange,
  deviation,
  forecastUntil,
  todayTotal,
  tomorrowTotal,
} from "../src/card-model.js";

const H = 3_600_000;
const TZ = "Europe/Berlin";
// 2026-01-10 00:00 in Berlin = 2026-01-09 23:00 UTC
const MIDNIGHT = Date.UTC(2026, 0, 9, 23);

function hours(start: number, count: number, value: number) {
  return Array.from({ length: count }, (_, i) => ({
    start: start + i * H,
    end: start + (i + 1) * H,
    value,
  }));
}

const point = (ts: number, energy: number | null, avg: number | null = energy) => ({
  ...{ ts, avg, energy },
  ...{ min: avg, max: avg },
});

describe("Modell der PV-Karte", () => {
  it("rechnet Tage in der Zeitzone der Anlage, unabhängig von der Zeitzone des Browsers", () => {
    // 00:30 Ortszeit ist in UTC noch der Vortag
    const now = MIDNIGHT + H / 2;
    expect(dayRange(now, TZ)).toEqual({ from: MIDNIGHT, to: MIDNIGHT + 24 * H });
    const slots = [...hours(MIDNIGHT - 24 * H, 24, 100), ...hours(MIDNIGHT, 48, 1000)];
    expect(todayTotal(slots, now, TZ)).toBe(24_000);
    expect(tomorrowTotal(slots, now, TZ)).toBe(24_000);
    expect(forecastUntil(slots, MIDNIGHT + 10 * H, TZ)).toBe(10_000);
  });

  it("berücksichtigt die Zeitumstellung (Tag mit 23 Stunden)", () => {
    const now = Date.UTC(2026, 2, 29, 10); // 29.03.2026, Sommerzeit ab 02:00
    const { from, to } = dayRange(now, TZ);
    expect(to - from).toBe(23 * H);
  });

  it("summiert die Ist-Energie und überspringt Lücken", () => {
    expect(actualOf([point(0, 250), point(900_000, null), point(1_800_000, 500)])).toBe(750);
    expect(actualOf([point(0, null)])).toBeNull();
    expect(actualSlots([point(0, 250, 1000), point(900_000, null, null)])).toEqual([
      { start: 0, end: 900_000, value: 1000 },
    ]);
  });

  it("liefert die Abweichung in ganzen Prozent", () => {
    expect(deviation(18_400, 15_200)).toBe(21);
    expect(deviation(9_000, 10_000)).toBe(-10);
    expect(deviation(1_000, 0)).toBeNull();
  });
});

describe("Pfade des PV-Diagramms", () => {
  it("skaliert auf den größten Wert plus 8 % und schließt Flächen über die Grundlinie", () => {
    const forecast = hours(0, 4, 1000);
    const actual = hours(0, 2, 1080);
    const paths = chartPaths(forecast, actual, 0, 4 * H, 400, 40);
    expect(paths.forecastLine).toBe("M50 5.7 L150 5.7 L250 5.7 L350 5.7");
    expect(paths.actualLine).toBe("M50 3 L150 3");
    expect(paths.actualArea).toBe("M50 3 L150 3 L150 40 L50 40 Z");
  });

  it("lässt Slots außerhalb des Tages weg und bleibt ohne Daten leer", () => {
    const paths = chartPaths(hours(-2 * H, 1, 500), [], 0, 4 * H, 400, 40);
    expect(paths).toEqual({ forecastArea: "", forecastLine: "", actualArea: "", actualLine: "" });
    expect(xOf(6 * H, 0, 4 * H, 400)).toBe(400);
  });
});

describe("Dachflächen ohne Prognose", () => {
  const device = (id: string, state: "ok" | "error" | "disabled" = "ok", more = {}) => ({
    ...{ id, addon: "forecast-solar", type: "forecast-solar-plane", enabled: true },
    ...{ status: { state, message: null }, ...more },
  });
  const slots = (device: string, quality: "good" | "stale" | "error" = "good") => ({
    ...{ device, capability: "forecast.pv@1", key: "slots", value: [], ts: 0 },
    quality,
  });

  it("zählt aktive Flächen des Addons ohne nutzbare Slots", () => {
    const devices = [
      device("sued"),
      device("west", "error"),
      device("ost"),
      device("alt", "disabled", { enabled: false }),
      device("fremd", "ok", { addon: "andere" }),
      device("plug", "ok", { type: "andere" }),
    ];
    const entries = [slots("sued", "stale"), slots("ost", "error")];
    expect(coverageOf(devices, "forecast-solar", entries)).toEqual({
      total: 3,
      missing: 2,
      failed: true,
    });
  });

  it("meldet keinen Fehler, wenn fehlende Flächen nur auf die erste Abfrage warten", () => {
    const devices = [device("sued"), device("west")];
    expect(coverageOf(devices, "forecast-solar", [slots("sued")])).toEqual({
      total: 2,
      missing: 1,
      failed: false,
    });
    expect(coverageOf([], "forecast-solar", [slots("sued")]).missing).toBe(0);
  });
});
