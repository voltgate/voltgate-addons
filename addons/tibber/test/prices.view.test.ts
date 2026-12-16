import type { ViewContext } from "@voltgate/sdk/view";
import { describe, expect, it, vi } from "vitest";
import "../src/views/prices.js";
import type { TibberPrices } from "../src/views/prices.js";

const QUARTER = 900_000;

function slotsFrom(start: number, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    start: start + i * QUARTER,
    end: start + (i + 1) * QUARTER,
    price: 20 + (i % 8),
  }));
}

function context(topics: Record<string, unknown>): ViewContext {
  return {
    addon: { id: "tibber", settings: {} },
    subscribe: (topic, _filter, callback) => {
      if (topic in topics) callback(topics[topic]);
      return () => undefined;
    },
    api: vi.fn(),
    navigate: vi.fn(),
    t: (key: string, params?: Record<string, string | number>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
    locale: () => "de",
    theme: () => "light",
    onEnvChange: () => () => undefined,
  };
}

async function mount(ctx: ViewContext): Promise<TibberPrices> {
  const el = document.createElement("tibber-prices") as TibberPrices;
  el.ctx = ctx;
  document.body.append(el);
  await el.updateComplete;
  return el;
}

describe("Tibber-Preiskarte (Slot dashboard.card)", () => {
  it("zeigt heute und morgen als Balken und hebt den aktuellen Preis hervor", async () => {
    const midnight = new Date(2026, 11, 14).getTime();
    const slots = slotsFrom(midnight, 192);
    const datapoints = [
      {
        device: "tarif",
        capability: "tariff.prices@1",
        key: "slots",
        value: slots,
        ts: 0,
        quality: "ok",
      },
      {
        device: "tarif",
        capability: "tariff.prices@1",
        key: "currency",
        value: "EUR",
        ts: 0,
        quality: "ok",
      },
    ];
    const now = midnight + 10 * QUARTER + 60_000;
    const el = await mount(
      context({ datapoints: { datapoints }, "site.live": { ts: now, home: null, nodes: [] } }),
    );
    const root = el.shadowRoot!;
    expect(root.querySelectorAll("[data-testid=tibber-day]")).toHaveLength(2);
    expect(root.querySelectorAll(".bar")).toHaveLength(192);
    expect(root.querySelectorAll(".bar.current")).toHaveLength(1);
    expect(root.querySelector("[data-testid=tibber-current]")?.textContent?.trim()).toBe(
      'tibber.card.now {"price":"22,0","currency":"EUR"}',
    );
    el.remove();
  });

  it("bleibt ohne Preise leer", async () => {
    const el = await mount(context({ datapoints: { datapoints: [] } }));
    expect(el.shadowRoot!.querySelector("voltgate-card")).toBeNull();
    el.remove();
  });
});
