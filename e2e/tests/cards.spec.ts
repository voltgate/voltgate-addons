// Karten der Übersicht von Forecast.Solar und Tibber gegen ihre HTTP-Fakes: Prognose heute mit
// Diagramm und „morgen“, Strompreis mit 24 Säulen und „morgen ab“
import {
  dayPeriods,
  startFakeForecastSolar,
  type FakeForecastSolar,
} from "../../addons/forecast-solar/test/fake-forecast-solar.js";
import {
  startFakeTibber,
  type FakePrice,
  type FakeTibber,
} from "../../addons/tibber/test/fake-tibber.js";
import { expect, test } from "../helpers/fixtures.js";

/** 10. Juni 2026, 12 Uhr in Berlin (Mitternacht = 9. Juni 22:00 UTC) */
const START = "2026-06-10T12:00:00+02:00";
const MIDNIGHT = Date.UTC(2026, 5, 9, 22);
const QUARTER = 900_000;
/** Bis alle WebSockets der Übersicht offen sind (siehe unten) */
const SOCKETS_OPEN = 20_000;

test.use({ setup: { addon: "forecast-solar", others: ["tibber"], startTime: START } });

let fakes: { forecast: FakeForecastSolar; tibber: FakeTibber } | undefined;

test.afterEach(async () => {
  await Promise.all([fakes?.forecast.close(), fakes?.tibber.close()]);
  fakes = undefined;
});

/** Viertelstundenpreise für heute und morgen; 13 Uhr ist am günstigsten */
function prices(): { today: FakePrice[]; tomorrow: FakePrice[] } {
  const slot = (i: number): FakePrice => ({
    total: Math.floor(i / 4) % 24 === 13 ? 0.12 : 0.25 + (i % 7) / 1000,
    startsAt: new Date(MIDNIGHT + i * QUARTER).toISOString(),
    currency: "EUR",
  });
  return {
    today: Array.from({ length: 96 }, (_, i) => slot(i)),
    tomorrow: Array.from({ length: 96 }, (_, i) => slot(96 + i)),
  };
}

test("Übersicht zeigt die Karten PV-Prognose und Strompreis", async ({ page, voltgate }) => {
  fakes = {
    forecast: await startFakeForecastSolar({
      periods: dayPeriods(["2026-06-10", "2026-06-11"], 5),
    }),
    tibber: await startFakeTibber(prices()),
  };
  await voltgate.login(page);
  const api = voltgate.api(page);
  await api.put("/api/v1/settings/system", {
    ...{ latitude: 52.52, longitude: 13.4, timezone: "Europe/Berlin" },
  });
  await api.createDevice({
    ...{ addon: "forecast-solar", type: "forecast-solar-plane", name: "Süddach" },
    config: { kwp: 5, apiUrl: fakes.forecast.url },
  });
  await api.createDevice({
    ...{ addon: "tibber", type: "tibber-tariff", name: "Tarif" },
    config: { token: fakes.tibber.state.token, apiUrl: fakes.tibber.url },
  });
  // Karten mit `requires` wählt die Shell beim Laden: nach dem Anlegen der Geräte neu laden
  await page.goto(`${voltgate.url}/#/overview`);
  await page.reload();

  // Die Shell öffnet je Abo einen WebSocket; Chrome baut sie zum selben Host nacheinander auf.
  // Die Sockets der Karten öffnen auf der Übersicht erst nach einigen Sekunden, unter Last nach mehr als 5 s
  const pv = page.locator("forecast-solar-card");
  await expect(pv.getByText("PV-Prognose")).toBeVisible({ timeout: SOCKETS_OPEN });
  await expect(pv.getByTestId("forecast-today")).toContainText("kWh");
  await expect(pv.getByTestId("forecast-tomorrow")).toHaveText(/^\d+(,\d)? kWh$/);
  await expect(pv.getByRole("img")).toHaveAttribute("aria-label", /^Prognose \d+ kWh/);
  await expect(pv.getByRole("link", { name: "Forecast.Solar" })).toBeVisible();

  const price = page.locator("tibber-prices");
  await expect(price.getByText("Strompreis · Tibber")).toBeVisible({ timeout: SOCKETS_OPEN });
  await expect(price.locator("rect")).toHaveCount(24);
  await expect(price.getByTestId("tibber-current")).toHaveText(/^\d+,\d ct$/);
  await expect(price.getByTestId("tibber-cheapest")).toHaveText("13–14 Uhr");
  await expect(price.getByTestId("tibber-tomorrow")).toHaveText("12,0 ct");

  // Beim Anordnen (nur am Desktop) zwei Tage wählen; die Wahl bleibt nach dem Neuladen
  if (test.info().project.name === "mobile") return;
  await page.getByTestId("arrange").click();
  await price.getByRole("radio", { name: "2 Tage" }).click();
  await page.getByTestId("arrange").click();
  await expect(price.getByRole("radio")).toHaveCount(0);
  await expect(price.locator("rect")).toHaveCount(48);
  await expect(price.getByTestId("tibber-tomorrow-average")).toHaveText(/^\d+,\d ct$/);
  await page.reload();
  await expect(price.locator("rect")).toHaveCount(48, { timeout: SOCKETS_OPEN });
  await expect(pv.getByTestId("forecast-deviation")).toBeVisible();
});
