// „Gefunden im Netzwerk“ mit go-e: Treffer `_go-e_go-eCharger._tcp` aus einer mDNS-Datei, Erkennung
// über die TXT-Einträge im Addon, dann „Gerät hinzufügen“ in drei Schritten (Fund, Verbindung mit
// Test, Einordnen); danach ist der Fund weg
import type { DiscoveryList } from "@voltgate/sdk/schema";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFakeGoe, type FakeGoe } from "../../addons/goe/test/fake-goe.js";
import { expect, test } from "../helpers/fixtures.js";

// Treffer der Discovery kommen aus dieser Datei, der Core liest sie bei jeder Suche
const MDNS_FILE = join(mkdtempSync(join(tmpdir(), "voltgate-addons-mdns-")), "mdns.json");
writeFileSync(MDNS_FILE, JSON.stringify({ services: [] }));

test.use({ setup: { addon: "goe", mdnsFile: MDNS_FILE } });

let fake: FakeGoe | undefined;

test.afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

/** Kündigt den Fake so an wie ein echter go-e V4 (Typ mit Großbuchstaben, TXT aus dem Heimnetz) */
function announce(goe: FakeGoe): void {
  const service = {
    name: "go-eCharger_254657",
    type: "_go-e_go-eCharger._tcp",
    host: "go-echarger_254657.local",
    addresses: [goe.host],
    port: goe.port,
    txt: {
      ...{ proto: "3", protocol: "2", version: "59.4", devicetype: "go-eCharger_V4" },
      ...{ devicefamily: "goecharger", manufacturer: "go-e" },
      ...{ friendly_name: "go-eCharger_254657", serial: "254657" },
    },
  };
  writeFileSync(MDNS_FILE, JSON.stringify({ services: [service] }));
}

test("Discovery: go-e in drei Schritten hinzufügen, danach ist der Fund weg", async ({
  page,
  voltgate,
}) => {
  fake = await startFakeGoe();
  announce(fake);
  await voltgate.login(page, "#/devices/new");

  // Schritt 1, Suchen: das Addon erkennt den Treffer aus den TXT-Einträgen
  const dialog = page.getByRole("dialog", { name: "Gerät hinzufügen" });
  const found = dialog.getByTestId("found");
  await found.getByRole("button", { name: "Suchen" }).click();
  const entry = found.locator("[data-entry]");
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("go-eCharger_254657");
  await expect(entry).toContainText(`${fake.host} · Addon go-e Charger`);
  await expect(entry).toContainText("go-eCharger_V4 · 254657 · 59.4");

  // Schritt 2 vorbelegt mit Host und Port: Name ändern, Verbindung testen, weiter
  await entry.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(dialog.getByTestId("connection-form")).toContainText("go-e");
  await expect(page.getByLabel("Name")).toHaveValue("go-eCharger_254657");
  await expect(page.getByLabel("Host")).toHaveValue(fake.host);
  await page.getByLabel("Name").fill("Wallbox");
  await dialog.getByRole("button", { name: "Verbindung testen" }).click();
  await expect(dialog.getByTestId("test-result")).toContainText("erreicht");
  await dialog.getByRole("button", { name: "Weiter" }).click();

  // Schritt 3: als Verbraucher einordnen
  const form = dialog.getByTestId("asset-form");
  await form.getByRole("radio", { name: "Verbraucher" }).click();
  await form.getByRole("button", { name: "Gerät anlegen" }).click();
  await expect(page).toHaveURL(/#\/devices\/wallbox$/);
  const { devices } = await voltgate
    .api(page)
    .get<{ devices: { id: string; addon: string; config?: unknown }[] }>("/api/v1/devices");
  expect(devices.find((device) => device.addon === "goe")?.id).toBe("wallbox");

  // Der Fund mit derselben IP ist weg, auch nach einer neuen Suche
  const api = voltgate.api(page);
  const list = await api.post<DiscoveryList>("/api/v1/discovery/scan", {});
  expect(list.entries).toEqual([]);
  await page.getByRole("link", { name: "Geräte" }).first().click();
  await expect(page.locator("[data-asset=wallbox]")).toBeVisible();
  await expect(page.getByTestId("discovery-banner")).toHaveCount(0);
});
