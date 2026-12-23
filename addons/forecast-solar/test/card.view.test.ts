import { renderView, viewApiError } from "@voltgate/sdk/testing";
import { describe, expect, it } from "vitest";
import "../src/views/card.js";
import type { ForecastSolarCard } from "../src/views/card.js";
import { timeAt, type ForecastSolarPvChart } from "../src/views/pv-chart.js";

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

const plane = (id: string, state: "ok" | "error") => ({
  ...{ id, addon: "forecast-solar", type: "forecast-solar-plane", name: id, enabled: true },
  ...{ created: 0, provides: ["forecast.pv@1"], model: null, identity: null },
  status: { state, message: state === "error" ? "Forecast.Solar: no PVGIS data" : null },
});

/** API der Karte: Historie und Geräte (Standard: beide Flächen ohne Fehler) */
function apiWith(devices: unknown[] = [plane("sued", "ok"), plane("west", "ok")]) {
  return (path: string): unknown => {
    if (path.startsWith("/api/v1/history/series?")) return series;
    if (path === "/api/v1/devices") return { devices };
    throw viewApiError(404, "not-found");
  };
}

function render(
  props: Record<string, unknown> = {},
  api: (path: string) => unknown = apiWith(),
  data: typeof live = live,
) {
  return renderView<ForecastSolarCard>("forecast-solar-card", props, {
    live: data,
    addon: "forecast-solar",
    timezone: "Europe/Berlin",
    api,
  });
}

const axis = (view: { root: ParentNode }) =>
  [...view.root.querySelectorAll(".day-axis span")].map((span) => span.textContent);

describe("Karte PV-Prognose (Slot dashboard.card)", () => {
  it("zeigt Diagramm, Achse und die Leiste heute, bisher, Abweichung, morgen", async () => {
    const view = await render();
    await view.waitFor(() => (view.text("forecast-actual") === "9 kWh" ? true : undefined));
    expect(view.text("forecast-today")).toBe("18 kWh");
    expect(view.text("forecast-deviation")).toBe("+20\u00a0%");
    expect(view.text("forecast-tomorrow")).toBe("18 kWh");
    expect(view.query('[data-testid="forecast-today"]')?.className).toBe("lead");
    expect(view.ctx.calls[0]?.path).toBe(
      `/api/v1/history/series?key=pv.power&from=${MIDNIGHT}&to=${NOW}&resolution=15m`,
    );
    const chart = view.query<HTMLElement & { from: number; to: number }>(
      "forecast-solar-pv-chart",
    )!;
    expect([chart.from, chart.to]).toEqual([MIDNIGHT, MIDNIGHT + 24 * H]);
    const svg = chart.shadowRoot!.querySelector("svg")!;
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("height")).toBe("64");
    expect(svg.getAttribute("aria-label")).toBe(
      'forecast-solar.card.chartActual {"forecast":"18","actual":"9"}',
    );
    expect(chart.shadowRoot!.querySelector(".actual-line")!.getAttribute("d")).not.toBe("");
    expect(chart.shadowRoot!.querySelector('[data-line="now"]')).not.toBeNull();
    expect(chart.shadowRoot!.querySelector('[data-line="split"]')).toBeNull();
    expect(axis(view)).toEqual(["0", "6", "12", "18", "24 h"]);
    const link = view.query("a")!;
    expect(link.getAttribute("href")).toBe("https://forecast.solar/");
    expect(link.getAttribute("title")).toBe("The restful API for solar production forecast data");
    expect(link.textContent).toBe("Forecast.Solar");
    expect(view.query(".day-legend")?.textContent).toContain("forecast-solar.card.forecast");
    expect(view.query(".day-legend")?.textContent).toContain("forecast-solar.card.actual");
    // Legende als Zeile über der Zeichenfläche, nicht darin
    expect(view.query(".day-legend + .day-plot forecast-solar-pv-chart")).not.toBeNull();
    expect(view.query("voltgate-card")?.hasAttribute("fill")).toBe(true);
  });

  it("zwei Tage: Diagramm bis morgen 24 Uhr mit Tagesgrenze, in der Leiste zusammen statt Abweichung", async () => {
    const view = await render({ options: { days: 2 } });
    await view.waitFor(() => (view.text("forecast-actual") === "9 kWh" ? true : undefined));
    const chart = view.query<ForecastSolarPvChart>("forecast-solar-pv-chart")!;
    expect([chart.from, chart.split, chart.to]).toEqual([
      MIDNIGHT,
      MIDNIGHT + 24 * H,
      MIDNIGHT + 48 * H,
    ]);
    await chart.updateComplete;
    expect(chart.shadowRoot!.querySelector('[data-line="split"]')).not.toBeNull();
    expect(chart.shadowRoot!.querySelector("svg")!.getAttribute("aria-label")).toBe(
      'forecast-solar.card.chartTwoDays {"forecast":"18","tomorrow":"18"}',
    );
    const labels = [...view.root.querySelectorAll(".stat-strip dt")].map((dt) => dt.textContent);
    expect(labels).toEqual([
      "forecast-solar.card.stat.today",
      "forecast-solar.card.stat.actual",
      "forecast-solar.card.stat.tomorrow",
      "forecast-solar.card.stat.total",
    ]);
    expect(view.text("forecast-total")).toBe("36 kWh");
    expect(view.text("forecast-deviation")).toBeUndefined();
    expect(axis(view)).toEqual(["Today", "12", "Tomorrow", "12", "24 h"]);
  });

  it("Zeiger im Diagramm: Prognose und Ist zu dieser Zeit statt heute und bisher", async () => {
    const view = await render({ options: { days: 2 } });
    await view.waitFor(() => (view.text("forecast-actual") === "9 kWh" ? true : undefined));
    const chart = view.query<ForecastSolarPvChart>("forecast-solar-pv-chart")!;
    const svgEl = chart.shadowRoot!.querySelector("svg")!;
    const point = async (hour: number) => {
      svgEl.dispatchEvent(new PointerEvent("pointermove", { clientX: (hour / 48) * 270 }));
      await view.update();
      await chart.updateComplete;
    };
    const labels = () =>
      [...view.root.querySelectorAll(".stat-strip dt")].map((dt) => dt.textContent);
    await point(9.5);
    expect(labels().slice(0, 2)).toEqual([
      'forecast-solar.card.at {"time":"09:00"}',
      "forecast-solar.card.stat.actualAt",
    ]);
    expect(view.text("forecast-today")).toBe("750 W");
    expect(view.text("forecast-actual")).toBe("900 W");
    expect(view.text("forecast-tomorrow")).toBe("18 kWh");
    expect(chart.shadowRoot!.querySelector('[data-line="hover"]')).not.toBeNull();
    await point(38.5);
    expect(labels()[0]).toBe('forecast-solar.card.atTomorrow {"time":"14:00"}');
    expect(view.text("forecast-actual")).toBe("–");
    svgEl.dispatchEvent(new PointerEvent("pointerleave"));
    await view.update();
    expect(labels()[0]).toBe("forecast-solar.card.stat.today");
    expect(view.text("forecast-today")).toBe("18 kWh");
    expect(chart.shadowRoot!.querySelector('[data-line="hover"]')).toBeNull();
  });

  it("timeAt: Zeitpunkt unter dem Zeiger, außerhalb null", () => {
    expect(timeAt(50, 100, 0, 1000)).toBe(500);
    expect(timeAt(-1, 100, 0, 1000)).toBeNull();
    expect(timeAt(100, 100, 0, 1000)).toBeNull();
    expect(timeAt(10, 0, 0, 1000)).toBeNull();
  });

  it("beim Anordnen statt der Quelle der Zeitraum; die Wahl geht als Ereignis an die Übersicht", async () => {
    const view = await render({ arranging: true, options: { days: 1, other: "x" } });
    expect(view.query("a")).toBeNull();
    const control = view.query<HTMLElement & { value: string; updateComplete: Promise<unknown> }>(
      '[data-testid="days"]',
    )!;
    expect(control.value).toBe("1");
    const chosen: unknown[] = [];
    view.el.addEventListener("voltgate-card-options", (event) =>
      chosen.push((event as CustomEvent).detail),
    );
    await control.updateComplete;
    control.shadowRoot!.querySelectorAll("button")[1].click();
    expect(chosen).toEqual([{ options: { days: 2, other: "x" } }]);
  });

  it("zeigt ohne Historie nur die Prognose", async () => {
    const view = await render({}, () => {
      throw viewApiError(500, "internal");
    });
    await view.waitFor(() => view.ctx.calls.length > 0 || undefined);
    await view.el.updateComplete;
    expect(view.text("forecast-actual")).toBe("–");
    expect(view.text("forecast-deviation")).toBe("–");
    const chart = view.query("forecast-solar-pv-chart")!;
    expect(chart.shadowRoot!.querySelector(".actual-line")!.getAttribute("d")).toBe("");
    expect(chart.shadowRoot!.querySelector("svg")!.getAttribute("aria-label")).toBe(
      'forecast-solar.card.chart {"forecast":"18"}',
    );
  });

  it("nennt Flächen ohne Prognose zwischen Diagramm und Leiste", async () => {
    const devices = [plane("sued", "ok"), plane("west", "ok"), plane("nord", "error")];
    const view = await render({}, apiWith(devices));
    await view.waitFor(() => view.query('[data-testid="forecast-missing"]') ?? undefined);
    const note = view.query('[data-testid="forecast-missing"]')!;
    expect(note.getAttribute("role")).toBe("status");
    expect(note.textContent).toContain('forecast-solar.card.missingSome {"missing":1,"total":3}');
    expect(note.textContent).toContain("forecast-solar.card.failed");
    expect(note.previousElementSibling?.className).toBe("day-axis");
    expect(note.nextElementSibling?.className).toBe("stat-strip");
    expect(view.text("forecast-today")).toBe("18 kWh");
    note.querySelector("button")!.click();
    expect(view.ctx.navigated).toEqual(["/devices"]);
  });

  it("bleibt sichtbar, wenn keine Fläche eine Prognose hat, und zeigt nur den Hinweis", async () => {
    const devices = [plane("sued", "error"), plane("west", "error")];
    const empty = { ...live, datapoints: { datapoints: [] } };
    const view = await render({}, apiWith(devices), empty);
    await view.waitFor(() => view.query('[data-testid="forecast-missing"]') ?? undefined);
    const text = view.query('[data-testid="forecast-missing"]')!.textContent;
    expect(text).toContain("forecast-solar.card.missingAll");
    expect(text).toContain("forecast-solar.card.failed");
    expect(view.query("voltgate-card")?.getAttribute("heading")).toBe("forecast-solar.card.title");
    expect(view.query("forecast-solar-pv-chart")).toBeNull();
    expect(view.query(".stat-strip")).toBeNull();
  });

  it("ohne Fehler wartet eine Fläche nur auf ihre erste Abfrage", async () => {
    const devices = [plane("sued", "ok"), plane("west", "ok"), plane("neu", "ok")];
    const view = await render({}, apiWith(devices));
    await view.waitFor(() => view.query('[data-testid="forecast-missing"]') ?? undefined);
    expect(view.query('[data-testid="forecast-missing"]')!.textContent).not.toContain(
      "forecast-solar.card.failed",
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
