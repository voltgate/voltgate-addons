// „Gefunden im Netzwerk“ mit Shelly: Treffer aus einer mDNS-Datei, Erkennung über das Addon, dann
// „Gerät hinzufügen“ in drei Schritten (Fund, Verbindung mit Test, Einordnen); danach schaltet die
// Regelung die Steckdose
import type { Page } from "@playwright/test";
import type { StartedVoltgate } from "@voltgate/sdk/testing/playwright";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFakeShelly, type FakeShelly } from "../../addons/shelly/test/fake-shelly.js";
import { CONTROL, expect, test } from "../helpers/fixtures.js";

// Treffer der Discovery kommen aus dieser Datei, der Core liest sie bei jeder Suche
const MDNS_FILE = join(mkdtempSync(join(tmpdir(), "voltgate-addons-mdns-")), "mdns.json");
writeFileSync(MDNS_FILE, JSON.stringify({ services: [] }));

/** Sonniger Junitag, 11 Uhr Ortszeit; 1 s echte Zeit = 1 min Core-Zeit */
const START = new Date(2026, 5, 21, 11, 0).toISOString();
test.use({ setup: { addon: "shelly", timeScale: 60, startTime: START, mdnsFile: MDNS_FILE } });

let fake: FakeShelly | undefined;

test.afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

function announce(shelly: FakeShelly): void {
  const service = {
    name: shelly.id,
    type: "_shelly._tcp",
    host: `${shelly.id}.local`,
    addresses: [shelly.host],
    port: shelly.port,
    txt: { gen: "2", app: "PlugSG3" },
  };
  writeFileSync(MDNS_FILE, JSON.stringify({ services: [service] }));
}

/** Netz, PV (8 kWp) und Haus aus dem Simulator; der Heizstab mit Nennleistung */
async function plant(page: Page, voltgate: StartedVoltgate): Promise<void> {
  const api = voltgate.api(page);
  const sim = (type: string, name: string, config = {}) => ({ type, name, config });
  await api.createAsset({ device: sim("sim-grid", "Netzzähler"), function: "grid", name: "Netz" });
  await api.createAsset({
    device: sim("sim-pv", "Dach", { kwp: 8 }),
    function: "producer",
    name: "PV",
  });
  await api.createAsset({
    device: sim("sim-house", "Hauslast"),
    function: "consumer",
    name: "Haus",
  });
  await api.put("/api/v1/consumers/heizstab", { settings: { nominalPower: 1500 } });
  await api.put("/api/v1/control/settings", CONTROL);
}

test("Discovery: Shelly in drei Schritten hinzufügen, die Regelung schaltet ihn", async ({
  page,
  voltgate,
}) => {
  fake = await startFakeShelly({ gen: 2, load: 1500 });
  announce(fake);
  await voltgate.login(page, "#/devices/new");

  // Schritt 1, Suchen: der Treffer kommt aus der mDNS-Datei, das Shelly-Addon erkennt ihn über GET /shelly
  const dialog = page.getByRole("dialog", { name: "Gerät hinzufügen" });
  const found = dialog.getByTestId("found");
  await found.getByRole("button", { name: "Suchen" }).click();
  const entry = found.locator("[data-entry]");
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("Fake Plug");
  await expect(entry).toContainText(`${fake.host} · Addon Shelly`);
  await expect(entry).toContainText("S3PL-00112EU · 2 · 1.4.4");

  // Schritt 2 vorbelegt: Name ändern, Verbindung testen, weiter
  await entry.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(dialog.getByTestId("connection-form")).toContainText("Shelly");
  await expect(page.getByLabel("Name")).toHaveValue("Fake Plug");
  await page.getByLabel("Name").fill("Heizstab");
  await dialog.getByRole("button", { name: "Verbindung testen" }).click();
  await expect(dialog.getByTestId("test-result")).toHaveText(
    "Shelly Plug S G3 erreicht · Kanäle: 1 · Gen 2 · Firmware 1.4.4",
  );
  await dialog.getByRole("button", { name: "Weiter" }).click();

  // Schritt 3: Modell und Erkanntes im Kopf; als schaltbarer Verbraucher einordnen
  const form = dialog.getByTestId("asset-form");
  await expect(form.getByTestId("connection-title")).toContainText("Shelly Plug S G3");
  await expect(form.getByTestId("connection-detected")).toHaveText("Erkannt: schalten und messen");
  await form.getByRole("radio", { name: "Verbraucher" }).click();
  await form.getByRole("switch", { name: "Schalten erlauben" }).click();
  await form.getByRole("button", { name: "Gerät anlegen" }).click();
  await expect(page).toHaveURL(/#\/devices\/heizstab$/);
  const { devices } = await voltgate
    .api(page)
    .get<{ devices: { id: string; addon: string }[] }>("/api/v1/devices");
  expect(devices.find((device) => device.addon === "shelly")?.id).toBe("heizstab");

  // In der Liste eingeordnet, der Hinweis auf neue Geräte ist weg
  await page.getByRole("link", { name: "Geräte" }).first().click();
  await expect(page.locator("[data-asset=heizstab]")).toBeVisible();
  await expect(page.getByTestId("discovery-banner")).toHaveCount(0);

  // Als Verbraucher in der Anlage: bei Überschuss schaltet die Regelung die Steckdose ein
  await plant(page, voltgate);
  await expect.poll(() => fake?.state.on, { timeout: 20_000 }).toBe(true);
  expect(fake.state.requests).toContain("Switch.Set");
});
