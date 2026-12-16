import { describe, expect, it } from "vitest";
import {
  dayEnergy,
  parseEvccTime,
  quarterEnergy,
  sessionOf,
  type EvccSession,
} from "../src/convert.js";

const session = (patch: Partial<EvccSession> = {}): EvccSession => ({
  id: 7,
  created: "2026-03-02 09:30:00+01:00",
  finished: "2026-03-02 11:30:00+01:00",
  loadpoint: "Garage",
  charged_kwh: 11,
  charge_duration: 7_200e9,
  solar_percentage: 25.5,
  price: 2.5,
  ...patch,
});

describe("parseEvccTime", () => {
  it("liest Zeiten des SQLite-Treibers mit Nanosekunden und Zone", () => {
    expect(parseEvccTime("2026-03-01 10:05:12.123456789+01:00")).toBe(
      Date.parse("2026-03-01T09:05:12.123Z"),
    );
    expect(parseEvccTime("2026-03-01T10:05:12Z")).toBe(Date.parse("2026-03-01T10:05:12Z"));
    expect(parseEvccTime("2026-03-01 10:05:12+0100")).toBe(Date.parse("2026-03-01T09:05:12Z"));
  });

  it("nimmt Unix-Sekunden und verwirft Nullzeit, Leeres und Unsinn", () => {
    expect(parseEvccTime(1772319600)).toBe(1772319600_000);
    expect(parseEvccTime("0001-01-01 00:00:00+00:00")).toBeNull();
    expect(parseEvccTime(null)).toBeNull();
    expect(parseEvccTime("gestern")).toBeNull();
  });
});

describe("Energie", () => {
  it("rechnet kWh in Wh und dreht beim Speicher das Vorzeichen", () => {
    expect(quarterEnergy("grid", 0.05, 0.3)).toBe(-250);
    expect(quarterEnergy("pv", 0.5, 0)).toBe(500);
    // evcc: energy = Laden, return = Entladen; voltgate: positiv = Entladen
    expect(quarterEnergy("battery", 0.1, 0.2)).toBe(100);
    expect(dayEnergy("battery", 0.8, 1.6)).toEqual({ importWh: 1600, exportWh: 800 });
    expect(dayEnergy("grid", 0.4, 2.4)).toEqual({ importWh: 400, exportWh: 2400 });
  });
});

describe("sessionOf", () => {
  it("übernimmt Energie, Solaranteil und Kosten", () => {
    expect(sessionOf(session(), "garage")).toEqual({
      ...{ id: "7", consumer: "garage", energy: 11_000, solar: 2805, cost: 2.5 },
      start: Date.parse("2026-03-02T08:30:00Z"),
      end: Date.parse("2026-03-02T10:30:00Z"),
    });
  });

  it("ergänzt ein fehlendes Ende aus charge_duration in Nanosekunden", () => {
    const open = sessionOf(session({ finished: "0001-01-01 00:00:00+00:00" }), "garage");
    expect(open?.end).toBe(Date.parse("2026-03-02T08:30:00Z") + 7_200_000);
  });

  it("verwirft Sitzungen ohne Beginn oder Ende", () => {
    expect(sessionOf(session({ created: null }), "garage")).toBeNull();
    expect(sessionOf(session({ finished: null, charge_duration: 0 }), "garage")).toBeNull();
  });

  it("begrenzt den Solaranteil und lässt fehlende oder negative Preise leer", () => {
    const result = sessionOf(session({ solar_percentage: 140, price: -1 }), "garage");
    expect(result).toMatchObject({ solar: 11_000, cost: null });
    expect(sessionOf(session({ price: null }), "garage")?.cost).toBeNull();
  });
});
