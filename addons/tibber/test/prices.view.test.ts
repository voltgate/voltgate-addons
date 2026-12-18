import { renderView } from "@voltgate/sdk/testing";
import { describe, expect, it } from "vitest";
import "../src/views/prices.js";
import type { TibberPrices } from "../src/views/prices.js";

const Q = 900_000;
const H = 3_600_000;
// 2026-12-14 00:00 in Berlin = 2026-12-13 23:00 UTC; die Tests laufen mit beliebiger Zeitzone
const MIDNIGHT = Date.UTC(2026, 11, 13, 23);

/** Stundenpreise heute: teuer bis 12 Uhr, 13–14 Uhr am günstigsten, danach mittel */
function hourPrice(hour: number): number {
  if (hour === 13) return 12;
  return hour < 12 ? 30 : 24.8;
}

function slots(days: number) {
  return Array.from({ length: days * 96 }, (_, i) => ({
    start: MIDNIGHT + i * Q,
    end: MIDNIGHT + (i + 1) * Q,
    price: i < 96 ? hourPrice(Math.floor(i / 4)) : 4.1 + (i % 4),
  }));
}

function live(days: number, now: number) {
  const entry = (key: string, value: unknown) => ({
    ...{ device: "tarif", capability: "tariff.prices@1", key, value },
    ...{ ts: 0, quality: "ok" },
  });
  const datapoints = [entry("slots", slots(days)), entry("currency", "EUR")];
  return { datapoints: { datapoints }, "site.live": { ts: now, home: null, nodes: [] } };
}

async function render(days: number, now: number) {
  return renderView<TibberPrices>(
    "tibber-prices",
    {},
    { live: live(days, now), timezone: "Europe/Berlin" },
  );
}

describe("Karte Strompreis · Tibber (Slot dashboard.card)", () => {
  it("zeigt den Preis jetzt, die günstigste Stunde und 24 Säulen", async () => {
    const view = await render(1, MIDNIGHT + 10 * H + 60_000);
    expect(view.text("tibber-current")).toBe("30,0 ct");
    expect(view.text("tibber-hint")).toBe(
      'tibber.card.now · tibber.card.cheapest {"from":"13","to":"14"}',
    );
    const bars = view.query("tibber-price-bars")!.shadowRoot!;
    const rects = [...bars.querySelectorAll("rect")];
    expect(rects).toHaveLength(24);
    expect(rects.filter((r) => r.getAttribute("class") === "current")).toHaveLength(1);
    expect(rects[10]?.getAttribute("class")).toBe("current");
    // Unter dem Mittel des Tages: 12 bis 23 Uhr
    expect(rects.filter((r) => r.getAttribute("class") === "cheap")).toHaveLength(12);
    expect(bars.querySelector("svg")!.getAttribute("aria-label")).toBe(
      'tibber.card.chart {"min":"12,0","max":"30,0"}',
    );
    expect(view.text("tibber-tomorrow")).toBeUndefined();
  });

  it("sagt „jetzt am günstigsten“ und zeigt morgen ab, wenn es Preise für morgen gibt", async () => {
    const view = await render(2, MIDNIGHT + 13 * H + 60_000);
    expect(view.text("tibber-current")).toBe("12,0 ct");
    expect(view.text("tibber-hint")).toBe("tibber.card.cheapestNow");
    expect(view.text("tibber-tomorrow")).toBe('tibber.card.tomorrowFrom {"price":"4,1"}');
  });

  it("bleibt ohne Preise leer", async () => {
    const view = await renderView<TibberPrices>(
      "tibber-prices",
      {},
      {
        live: { datapoints: { datapoints: [] } },
      },
    );
    expect(view.query("voltgate-card")).toBeNull();
  });
});
