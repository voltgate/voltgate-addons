import { renderView, viewApiError } from "@voltgate/sdk/testing";
import { describe, expect, it } from "vitest";
import "../src/views/card.js";
import type { ForecastSolarCard } from "../src/views/card.js";

const H = 3_600_000;
const Q = 900_000;
// 2026-01-10 00:00 in Berlin = 2026-01-09 23:00 UTC; die Tests laufen mit beliebiger Zeitzone
const MIDNIGHT = Date.UTC(2026, 0, 9, 23);
const NOW = MIDNIGHT + 10 * H;

function hours(start: number, count: number, power: number) {
  return Array.from({ length: count }, (_, i) => ({
    start: start + i * H,
    end: start + (i + 1) * H,
    power,
  }));
}

const entry = (device: string, key: string, value: unknown) => ({
  ...{ device, capability: "forecast.pv@1", key, value },
  ...{ ts: 0, quality: "good" },
});

/** Zwei Flächen: heute 18 kWh, morgen 18 kWh; bis 10:00 erwartet 7,5 kWh */
const live = {
  datapoints: {
    datapoints: [
      entry("sued", "slots", hours(MIDNIGHT, 48, 500)),
      entry("west", "slots", hours(MIDNIGHT, 48, 250)),
    ],
  },
  "site.live": { ts: NOW },
};

/** 40 Viertelstunden bis 10:00 mit je 225 Wh = 9 kWh, also +20 % */
const series = {
  resolution: "15m",
  series: [
    {
      key: "pv.power",
      points: Array.from({ length: 40 }, (_, i) => ({
        ...{ ts: MIDNIGHT + i * Q, avg: 900, min: 900, max: 900 },
        energy: 225,
      })),
    },
  ],
};

describe("Karte PV-Prognose (Slot dashboard.card)", () => {
  it("zeigt Prognose heute, bisher mit Abweichung, Diagramm, Legende und morgen", async () => {
    const view = await renderView<ForecastSolarCard>(
      "forecast-solar-card",
      {},
      {
        live,
        timezone: "Europe/Berlin",
        api: (path) => {
          if (path.startsWith("/api/v1/history/series?")) return series;
          throw viewApiError(404, "not-found");
        },
      },
    );
    await view.waitFor(() => view.text("forecast-hint")?.includes("soFar") || undefined);
    expect(view.text("forecast-today")).toBe("18 kWh");
    expect(view.text("forecast-hint")).toBe(
      'forecast-solar.card.today · forecast-solar.card.soFar {"energy":"9"} (+20\u00a0%)',
    );
    expect(view.text("forecast-tomorrow")).toBe('forecast-solar.card.tomorrow {"energy":"18"}');
    expect(view.ctx.calls[0]?.path).toBe(
      `/api/v1/history/series?key=pv.power&from=${MIDNIGHT}&to=${NOW}&resolution=15m`,
    );
    const chart = view.query("forecast-solar-pv-chart")!;
    const svg = chart.shadowRoot!.querySelector("svg")!;
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe(
      'forecast-solar.card.chartActual {"forecast":"18","actual":"9"}',
    );
    expect(chart.shadowRoot!.querySelector(".actual-line")!.getAttribute("d")).not.toBe("");
    expect(chart.shadowRoot!.querySelector("[data-now]")).not.toBeNull();
    expect([...chart.shadowRoot!.querySelectorAll("text")].map((t) => t.textContent)).toEqual([
      "06",
      "12",
      "18",
    ]);
    const link = view.query("a")!;
    expect(link.getAttribute("href")).toBe("https://forecast.solar/");
    expect(link.getAttribute("title")).toBe("The restful API for solar production forecast data");
    expect(link.textContent).toBe("Forecast.Solar");
    expect(view.root.textContent).toContain("forecast-solar.card.forecast");
    expect(view.root.textContent).toContain("forecast-solar.card.actual");
  });

  it("zeigt ohne Historie nur die Prognose", async () => {
    const view = await renderView<ForecastSolarCard>(
      "forecast-solar-card",
      {},
      {
        live,
        api: () => {
          throw viewApiError(500, "internal");
        },
      },
    );
    await view.waitFor(() => view.ctx.calls.length > 0 || undefined);
    await view.el.updateComplete;
    expect(view.text("forecast-hint")).toBe("forecast-solar.card.today");
    const chart = view.query("forecast-solar-pv-chart")!;
    expect(chart.shadowRoot!.querySelector(".actual-line")!.getAttribute("d")).toBe("");
    expect(chart.shadowRoot!.querySelector("svg")!.getAttribute("aria-label")).toBe(
      'forecast-solar.card.chart {"forecast":"18"}',
    );
  });

  it("bleibt ohne Prognose leer", async () => {
    const view = await renderView<ForecastSolarCard>(
      "forecast-solar-card",
      {},
      {
        live: { datapoints: { datapoints: [] } },
      },
    );
    expect(view.query("voltgate-card")).toBeNull();
  });
});
