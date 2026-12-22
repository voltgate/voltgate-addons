// go-e, LG ESS und Tibber gemeinsam gegen ihre HTTP-Fakes: Regelung der Wallbox, Bilanz in der Übersicht,
// Preiskarte von Tibber
import type { Page } from "@playwright/test";
import type { StartedVoltgate } from "@voltgate/sdk/testing/playwright";
import { startFakeGoe, type FakeGoe } from "../../addons/goe/test/fake-goe.js";
import { startFakeEss, type FakeEss } from "../../addons/lg-ess/test/fake-lg-ess.js";
import {
  startFakeBridge,
  startFakeTibber,
  type FakeBridge,
  type FakePrice,
  type FakeTibber,
} from "../../addons/tibber/test/fake-tibber.js";
import { CONTROL, expect, test } from "../helpers/fixtures.js";

/** Sonniger Junitag, 11 Uhr Ortszeit; 1 s echte Zeit = 1 min Core-Zeit */
const START = new Date(2026, 5, 21, 11, 0);
test.use({
  setup: {
    ...{ addon: "tibber", others: ["lg-ess", "goe"] },
    ...{ timeScale: 60, startTime: START.toISOString() },
  },
});

/** Hausverbrauch ohne Wallbox in W */
const HOUSE = 1500;
const QUARTER = 900_000;

interface Fakes {
  goe: FakeGoe;
  ess: FakeEss;
  bridge: FakeBridge;
  tibber: FakeTibber;
}

let fakes: Fakes | undefined;

test.afterEach(async () => {
  if (!fakes) return;
  await Promise.all(Object.values(fakes).map((fake: { close(): Promise<void> }) => fake.close()));
  fakes = undefined;
});

/** Preise für heute und morgen ab Mitternacht (Ortszeit) des Testtags */
function prices(): { today: FakePrice[]; tomorrow: FakePrice[] } {
  const midnight = new Date(START.getFullYear(), START.getMonth(), START.getDate()).getTime();
  const slot = (i: number): FakePrice => ({
    total: 0.2 + (i % 96) / 1000,
    startsAt: new Date(midnight + i * QUARTER).toISOString(),
    currency: "EUR",
  });
  return {
    today: Array.from({ length: 96 }, (_, i) => slot(i)),
    tomorrow: Array.from({ length: 96 }, (_, i) => slot(96 + i)),
  };
}

/** Netz am Pulse = Haus + Wallbox − PV − Entladen (positiv = Bezug); folgt den anderen Fakes */
async function startFakes(): Promise<Fakes> {
  const goe = await startFakeGoe();
  const ess = await startFakeEss({ model: "home-8-10" });
  ess.state.battery = 0;
  const bridge = await startFakeBridge();
  Object.defineProperty(bridge.state, "power", {
    get: () => HOUSE + goe.power() - ess.state.pv - ess.state.battery,
  });
  const tibber = await startFakeTibber(prices());
  return { goe, ess, bridge, tibber };
}

async function plant(page: Page, voltgate: StartedVoltgate, f: Fakes): Promise<void> {
  const api = voltgate.api(page);
  const at = (fake: { host: string; port: number }) => ({ host: fake.host, port: fake.port });
  const ids = {
    grid: await api.createDevice({
      ...{ addon: "tibber", type: "tibber-pulse", name: "Pulse" },
      config: { connection: "bridge", ...at(f.bridge), password: f.bridge.state.password },
    }),
    ess: await api.createDevice({
      ...{ addon: "lg-ess", type: "lg-ess", name: "LG ESS" },
      config: { ...at(f.ess), password: f.ess.password },
    }),
    goe: await api.createDevice({
      addon: "goe",
      type: "goe-charger",
      name: "go-e",
      config: at(f.goe),
    }),
  };
  await api.createDevice({
    ...{ addon: "tibber", type: "tibber-tariff", name: "Tarif" },
    config: { token: f.tibber.state.token, apiUrl: f.tibber.url },
  });
  // Geräte an den Verbindungen (voltgate ab 0.7.0); das LG ESS trägt PV und Speicher
  await api.createAsset({ device: ids.grid, function: "grid", name: "Netz" });
  await api.createAsset({ device: ids.ess, function: "producer", name: "PV" });
  await api.createAsset({ device: ids.ess, function: "storage", name: "Speicher" });
  await api.createAsset({
    device: ids.goe,
    function: "consumer",
    name: "Wallbox",
    switchable: true,
  });
  await api.put("/api/v1/control/settings", CONTROL);
}

test("Energiegeräte: go-e, LG ESS und Tibber Pulse lokal ergeben eine geschlossene Bilanz", async ({
  page,
  voltgate,
}) => {
  fakes = await startFakes();
  const { goe, ess, bridge } = fakes;
  await voltgate.login(page);
  goe.plugIn();
  await plant(page, voltgate, fakes);

  // Die Regelung schaltet bei 2,5 kW Überschuss auf eine Phase und gibt Strom frei
  await expect.poll(() => goe.state.psm, { timeout: 30_000 }).toBe(1);
  await expect.poll(() => goe.state.frc, { timeout: 15_000 }).toBe(2);
  expect(goe.state.amp).toBeGreaterThanOrEqual(6);
  expect(goe.state.amp).toBeLessThanOrEqual(11);
  expect(goe.power()).toBeGreaterThan(0);

  // Übersicht: Netz vom Pulse, PV vom ESS; der Verbrauch ist die Bilanz aus Haus und Wallbox
  await page.getByRole("navigation").getByRole("link", { name: "Übersicht", exact: true }).click();
  const consumption = page.locator("g[data-node=consumption]");
  await expect(consumption).toBeVisible();
  await expect
    .poll(
      async () =>
        Math.abs(Number(await consumption.getAttribute("data-power")) - HOUSE - goe.power()),
      { timeout: 15_000 },
    )
    .toBeLessThan(50);
  const grid = page.locator("g[data-node=grid]");
  await expect
    .poll(
      async () => Number(await grid.getAttribute("data-power")) === Math.round(bridge.state.power),
    )
    .toBe(true);
  expect(ess.state.logins).toBe(1);

  // Die Preiskarte von Tibber zeigt die Stunden des Tages, den Preis jetzt und „Morgen ab“
  const card = page.locator("tibber-prices");
  await expect(card.getByText("Strompreis · Tibber")).toBeVisible();
  await expect(card.locator("rect")).toHaveCount(24);
  await expect(card.getByTestId("tibber-current")).toContainText("ct");
  await expect(card.getByText("Morgen ab")).toBeVisible();
  await expect(card.getByTestId("tibber-tomorrow")).toContainText("ct");
});
