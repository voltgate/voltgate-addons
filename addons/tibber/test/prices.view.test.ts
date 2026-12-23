import { renderView } from "@voltgate/sdk/testing";
import { describe, expect, it } from "vitest";
import { hourAt } from "../src/views/price-bars.js";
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

async function render(days: number, now: number, props: Record<string, unknown> = {}) {
  return renderView<TibberPrices>("tibber-prices", props, {
    live: live(days, now),
    timezone: "Europe/Berlin",
  });
}

type Bars = HTMLElement & { hours: unknown[]; split: number; updateComplete: Promise<unknown> };
const rectsOf = (bars: Bars) => [...bars.shadowRoot!.querySelectorAll("rect")];
const labels = (view: { root: ParentNode }) =>
  [...view.root.querySelectorAll(".stat-strip dt")].map((dt) => dt.textContent);

describe("Karte Strompreis · Tibber (Slot dashboard.card)", () => {
  it("ein Tag: Säulen, Achse und Leiste jetzt, günstigste Stunde, Ø heute, morgen", async () => {
    const view = await render(1, MIDNIGHT + 10 * H + 60_000);
    expect(view.text("tibber-current")).toBe("30,0 ct");
    expect(view.query('[data-testid="tibber-current"]')?.className).toBe("lead");
    expect(view.text("tibber-cheapest")).toBe('tibber.card.hours {"from":"13","to":"14"}');
    // (12 × 30 + 12 + 11 × 24,8) / 24
    expect(view.text("tibber-average")).toBe("26,9 ct");
    expect(labels(view)[3]).toBe("tibber.card.stat.tomorrow");
    expect(view.text("tibber-tomorrow")).toBe("tibber.card.pending");
    const bars = view.query<Bars>("tibber-price-bars")!;
    const rects = rectsOf(bars);
    expect(rects).toHaveLength(24);
    expect(rects.filter((r) => r.classList.contains("current"))).toHaveLength(1);
    expect(rects[10]?.getAttribute("class")).toBe("current");
    // Unter dem Mittel des Tages: 12 bis 23 Uhr; vergangene Stunden ohne eigene Klasse
    expect(rects.filter((r) => r.classList.contains("cheap"))).toHaveLength(12);
    expect(rects[9]?.getAttribute("class")).toBe("");
    expect(bars.shadowRoot!.querySelector("svg")!.getAttribute("aria-label")).toBe(
      'tibber.card.chart {"min":"12,0","max":"30,0"}',
    );
    expect(bars.shadowRoot!.querySelector("[data-split]")).toBeNull();
    // Leere Legendenzeile, damit die Säulen auf der Höhe der anderen Tageskarten beginnen
    expect(view.query(".day-legend + .day-plot tibber-price-bars")).toBe(bars);
    expect(view.query(".day-legend")?.textContent).toBe("");
    expect(bars.shadowRoot!.querySelector("svg")!.getAttribute("height")).toBe("64");
    const axis = [...view.root.querySelectorAll(".day-axis span")].map((s) => s.textContent);
    expect(axis).toEqual(["0", "6", "12", "18", "24 h"]);
    expect(view.query("voltgate-mode-switch")).toBeNull();
  });

  it("sagt „jetzt“, wenn die aktuelle Stunde die günstigste ist, und zeigt morgen ab", async () => {
    const view = await render(2, MIDNIGHT + 13 * H + 60_000);
    expect(view.text("tibber-current")).toBe("12,0 ct");
    expect(view.text("tibber-cheapest")).toBe("tibber.card.cheapestNow");
    expect(labels(view)[3]).toBe("tibber.card.stat.tomorrowFrom");
    expect(view.text("tibber-tomorrow")).toBe("4,1 ct");
  });

  it("zwei Tage: 48 Säulen mit Tagesgrenze, in der Leiste Ø heute, morgen günstig und Ø morgen", async () => {
    const view = await render(2, MIDNIGHT + 10 * H, { options: { days: 2 } });
    const bars = view.query<Bars>("tibber-price-bars")!;
    await bars.updateComplete;
    expect(bars.hours).toHaveLength(48);
    expect(bars.split).toBe(24);
    expect(rectsOf(bars)).toHaveLength(48);
    expect(bars.shadowRoot!.querySelector("[data-split]")).not.toBeNull();
    expect(labels(view)).toEqual([
      "tibber.card.stat.now",
      "tibber.card.stat.average",
      "tibber.card.stat.tomorrowCheapest",
      "tibber.card.stat.tomorrowAverage",
    ]);
    // Morgen kostet jede Stunde im Mittel 5,6 ct, die erste gilt als günstigste
    expect(view.text("tibber-tomorrow-cheapest")).toBe('tibber.card.hours {"from":"0","to":"1"}');
    expect(view.text("tibber-tomorrow-average")).toBe("5,6 ct");
    expect(view.text("tibber-pending")).toBeUndefined();
    expect(bars.shadowRoot!.querySelector("svg")!.getAttribute("aria-label")).toBe(
      'tibber.card.chartTwoDays {"min":"5,6","max":"30,0"}',
    );
    const axis = [...view.root.querySelectorAll(".day-axis span")].map((s) => s.textContent);
    expect(axis).toEqual(["Today", "12", "Tomorrow", "12", "24 h"]);
  });

  it("Zeiger über einer Säule: in der Leiste deren Stunde und Preis statt „Jetzt“", async () => {
    const view = await render(2, MIDNIGHT + 10 * H, { options: { days: 2 } });
    const bars = view.query<Bars>("tibber-price-bars")!;
    await bars.updateComplete;
    const svgEl = bars.shadowRoot!.querySelector("svg")!;
    const step = 260 / 48;
    // Mitte der Säule von morgen 13 Uhr (Index 37)
    svgEl.dispatchEvent(new PointerEvent("pointermove", { clientX: 37.5 * step }));
    await view.update();
    await bars.updateComplete;
    expect(labels(view)[0]).toBe('tibber.card.hoursTomorrow {"from":"13","to":"14"}');
    expect(view.text("tibber-current")).toBe("5,6 ct");
    expect(rectsOf(bars)[37]?.getAttribute("class")).toBe("hover");
    svgEl.dispatchEvent(new PointerEvent("pointermove", { clientX: 13.5 * step }));
    await view.update();
    expect(labels(view)[0]).toBe('tibber.card.hours {"from":"13","to":"14"}');
    expect(view.text("tibber-current")).toBe("12,0 ct");
    svgEl.dispatchEvent(new PointerEvent("pointerleave"));
    await view.update();
    expect(labels(view)[0]).toBe("tibber.card.stat.now");
    expect(view.text("tibber-current")).toBe("30,0 ct");
  });

  it("hourAt: Stunde unter dem Zeiger, ohne Preis oder außerhalb -1", () => {
    const hours = [
      { start: 0, end: H, price: 10 },
      { start: H, end: 2 * H, price: null },
    ];
    expect(hourAt(hours, 10, 100)).toBe(0);
    expect(hourAt(hours, 60, 100)).toBe(-1);
    expect(hourAt(hours, -1, 100)).toBe(-1);
    expect(hourAt(hours, 100, 100)).toBe(-1);
    expect(hourAt(hours, 10, 0)).toBe(-1);
  });

  it("zwei Tage ohne Preise für morgen: Hinweis in der zweiten Hälfte, morgen ohne Werte", async () => {
    const view = await render(1, MIDNIGHT + 10 * H, { options: { days: 2 } });
    const pending = view.query<HTMLElement>('[data-testid="tibber-pending"]');
    expect(pending?.textContent?.trim()).toBe("tibber.card.pendingChart");
    expect(pending?.style.left).toBe("50%");
    expect(view.text("tibber-tomorrow-cheapest")).toBe("–");
    expect(view.text("tibber-tomorrow-average")).toBe("–");
    const bars = view.query<Bars>("tibber-price-bars")!;
    expect(bars.hours).toHaveLength(48);
    expect(rectsOf(bars)).toHaveLength(24);
  });

  it("beim Anordnen wählbar 1 oder 2 Tage; die Wahl geht als Ereignis an die Übersicht", async () => {
    const view = await render(1, MIDNIGHT + 10 * H, { arranging: true, options: { days: 2 } });
    const control = view.query<HTMLElement & { value: string; updateComplete: Promise<unknown> }>(
      '[data-testid="days"]',
    )!;
    expect(control.value).toBe("2");
    const chosen: unknown[] = [];
    view.el.addEventListener("voltgate-card-options", (event) =>
      chosen.push((event as CustomEvent).detail),
    );
    await control.updateComplete;
    control.shadowRoot!.querySelectorAll("button")[0].click();
    expect(chosen).toEqual([{ options: { days: 1 } }]);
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
