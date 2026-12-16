// Inbox „Gefunden im Netzwerk“ mit Shelly: Treffer aus einer mDNS-Datei, Erkennung über das Addon,
// Hinzufügen aus dem vorausgefüllten Dialog, danach schaltet die Regelung die Steckdose
import type { Page } from "@playwright/test";
import { siteNode, type StartedVoltgate } from "@voltgate/sdk/testing/playwright";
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

/** Netz, PV (8 kWp) und Haus aus dem Simulator, dazu die Shelly-Steckdose als Verbraucher */
async function plant(page: Page, voltgate: StartedVoltgate, shelly: string): Promise<void> {
  const api = voltgate.api(page);
  const grid = await api.createDevice({ type: "sim-grid", name: "Netzzähler" });
  const pv = await api.createDevice({ type: "sim-pv", name: "Dach", config: { kwp: 8 } });
  const house = await api.createDevice({ type: "sim-house", name: "Hauslast" });
  await api.setSite([
    siteNode("netz", "grid", grid, "meter.power@1"),
    siteNode("pv", "producer", pv, "meter.power@1"),
    siteNode("haus", "consumer", house, "meter.power@1"),
    siteNode("heizstab", "consumer", shelly, "switch@1"),
  ]);
  await api.put("/api/v1/consumers/heizstab", { settings: { nominalPower: 1500 } });
  await api.put("/api/v1/control/settings", CONTROL);
}

test("Discovery: Shelly aus der Inbox hinzufügen, die Regelung schaltet ihn", async ({
  page,
  voltgate,
}) => {
  fake = await startFakeShelly({ gen: 2, load: 1500 });
  announce(fake);
  await voltgate.login(page, "#/settings/devices");

  // Suchen: der Treffer kommt aus der mDNS-Datei, das Shelly-Addon erkennt ihn über GET /shelly
  const inbox = page.locator("voltgate-device-inbox");
  await inbox.getByRole("button", { name: "Suchen" }).click();
  const entry = inbox.locator("li[data-entry]");
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("Fake Plug");
  await expect(entry).toContainText("Shelly-Schalter");
  await expect(entry).toContainText("S3PL-00112EU · 2 · 1.4.4");

  // Hinzufügen öffnet den Dialog vorausgefüllt
  await entry.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(page.getByLabel("Name")).toHaveValue("Fake Plug");
  await page.getByLabel("Name").fill("Heizstab");
  await page.getByRole("button", { name: "Verbindung testen" }).click();
  await expect(page.getByTestId("test-result")).toHaveText(
    "Shelly PlugSG3 erreicht, Gen 2, Firmware 1.4.4",
  );
  await page.getByRole("button", { name: "Speichern" }).click();
  const power = page.locator("[data-capability='meter.power@1'] [data-key=power] voltgate-value");
  await expect(power).toBeVisible();

  // Das angelegte Gerät verschwindet aus der Inbox
  await page.getByRole("button", { name: "Zurück" }).click();
  await expect(inbox.getByText("Keine neuen Geräte gefunden.")).toBeVisible();

  // Als Verbraucher in der Anlage: bei Überschuss schaltet die Regelung die Steckdose ein
  const { devices } = await voltgate
    .api(page)
    .get<{ devices: { id: string; addon: string }[] }>("/api/v1/devices");
  expect(devices.find((device) => device.addon === "shelly")?.id).toBe("heizstab");
  await plant(page, voltgate, "heizstab");
  await expect.poll(() => fake?.state.on, { timeout: 20_000 }).toBe(true);
  expect(fake.state.requests).toContain("Switch.Set");
});
