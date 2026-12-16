import { renderView } from "@voltgate/sdk/testing";
import { describe, expect, it } from "vitest";
import "../src/views/card.js";
import type { ForecastSolarCard } from "../src/views/card.js";

const H = 3_600_000;

function hours(start: number, count: number, power: number) {
  return Array.from({ length: count }, (_, i) => ({
    start: start + i * H,
    end: start + (i + 1) * H,
    power,
  }));
}

describe("Prognosekarte (Slot dashboard.card)", () => {
  it("zeigt den Rest für heute, morgen und den Quellenhinweis", async () => {
    const today = new Date(2026, 0, 10).getTime();
    const entry = (device: string, key: string, value: unknown) => ({
      ...{ device, capability: "forecast.pv@1", key, value },
      ...{ ts: 0, quality: "good" },
    });
    const datapoints = [
      entry("sued", "slots", hours(today, 48, 500)),
      entry("sued", "remainingToday", 2500),
      entry("west", "slots", hours(today, 48, 250)),
      entry("west", "remainingToday", 1250),
    ];
    const live = { datapoints: { datapoints }, "site.live": { ts: today + 10 * H } };
    const view = await renderView<ForecastSolarCard>("forecast-solar-card", {}, { live });
    expect(view.text("forecast-remaining")).toBe('forecast-solar.card.remaining {"energy":"3,8"}');
    expect(view.text("forecast-tomorrow")).toBe('forecast-solar.card.tomorrow {"energy":"18"}');
    const root = view.root;
    expect(root.querySelectorAll(".bar")).toHaveLength(24);
    const link = root.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("https://forecast.solar/");
    expect(link.getAttribute("title")).toBe("The restful API for solar production forecast data");
    expect(link.textContent).toBe("Forecast.Solar");
  });
});
