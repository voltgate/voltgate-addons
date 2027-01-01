// Umstieg von evcc über die Seite des Addons: Historie aus der Fixture übernehmen (Schritt 4), umstellen
// mit Bestätigung und Rückfrage und zurück in den Schattenbetrieb
import type { Page } from "@playwright/test";
import type { SessionList, ShadowStatus } from "@voltgate/sdk/schema";
import { resolve } from "node:path";
import { ADDONS_DIR, expect, test } from "../helpers/fixtures.js";

const FIXTURE = resolve(ADDONS_DIR, "evcc-import/test/fixtures/evcc.db");
/** Zwei Tage nach den Daten der Fixture (2026-03-01 und -02), Mittag in Berlin */
test.use({ setup: { addon: "evcc-import", startTime: "2026-03-04T11:00:00.000Z" } });

const isMobile = () => test.info().project.name === "mobile";

/** Seite über die Navigation öffnen; mobil steht sie unter „Mehr“ (voltgate ab 0.6.0) */
async function openGuide(page: Page): Promise<void> {
  if (isMobile()) await page.getByRole("link", { name: "Mehr" }).click();
  await page.getByRole("link", { name: "Umstieg von evcc" }).filter({ visible: true }).click();
}

/** Schritt wählen; mobil ist die Liste zugeklappt */
async function openStep(page: Page, n: number): Promise<void> {
  if (isMobile()) await page.getByRole("button", { name: "Alle Schritte" }).click();
  await page.getByTestId(`step-${n}`).click();
}

test("Umstieg von evcc: Fixture hochladen, Zuordnung bestätigen, importieren, in der Historie sehen", async ({
  page,
  voltgate,
}) => {
  await voltgate.login(page, "#/addons/evcc-import");
  const api = voltgate.api(page);
  const ids = {
    grid: await api.createDevice({ type: "sim-grid", name: "Netzzähler" }),
    garage: await api.createDevice({ type: "sim-charger", name: "Wallbox" }),
    heater: await api.createDevice({
      type: "sim-switch",
      name: "Heizstab",
      config: { power: 2000 },
    }),
  };
  const position = { latitude: 52.52, longitude: 13.4 };
  await api.put("/api/v1/settings/system", { ...position, timezone: "Europe/Berlin" });
  // Geräte an den Verbindungen (voltgate ab 0.7.0); die Kennung folgt dem Namen
  await api.createAsset({ device: ids.grid, function: "grid", name: "Netz" });
  await api.createAsset({ device: ids.garage, function: "consumer", name: "Garage" });
  await api.createAsset({ device: ids.heater, function: "consumer", name: "Heizstab" });

  // `voltgate-addon dev` hat das Addon mit beiden Berechtigungen installiert und aktiviert
  // (Seite des Addons unter „Addons“, voltgate ab 0.6.0)
  await expect(page.getByTestId("state")).toHaveText("Läuft");

  // Leitfaden: Netz, Verbraucher und Standort sind da, also ist Schritt 1 erledigt
  await openGuide(page);
  await expect(page.getByTestId("step-title")).toHaveText("evcc sichern und stoppen");
  await expect(page.getByTestId("step-1")).toHaveAttribute("data-state", "done");

  // Schritt 4: Anleitung, Upload, Zuordnung nach Namen
  await openStep(page, 4);
  await expect(page.getByTestId("backup-guide")).toContainText("Sichern & Wiederherstellen");
  await expect(page.getByText("scp pi:/var/lib/evcc/evcc.db .")).toBeHidden();
  await page.getByLabel("Sicherung auswählen").setInputFiles(FIXTURE);
  await expect(page.getByTestId("mapping-row")).toHaveCount(8);
  await expect(page.getByRole("combobox", { name: /^Garage(?! Dach)/ })).toHaveValue("garage");
  await expect(page.getByRole("combobox", { name: /^Heizstab/ })).toHaveValue("heizstab");
  await expect(page.getByRole("combobox", { name: /^Carport/ })).toHaveValue("");

  // Vorschau und Import
  await page.getByRole("button", { name: "Vorschau" }).click();
  await expect(page.getByTestId("preview-sessions")).toHaveText("2 Ladevorgänge mit 17 kWh");
  await page.getByRole("button", { name: "Importieren" }).click();
  const report = page.getByTestId("import-report");
  await expect(report).toContainText("Viertelstunden: 96 übernommen, 0 schon vorhanden");
  await expect(report).toContainText("Ladevorgänge: 2 übernommen");
  await expect(page.getByTestId("step-4")).toHaveAttribute("data-state", "done");

  const list = await api.get<SessionList>("/api/v1/history/sessions?consumer=garage");
  expect(list.sessions.map((s) => s.energy).sort()).toEqual([11_000, 6000]);

  // Historie: der 2. März zeigt Energie und die Ladevorgänge der Garage
  await page.getByRole("button", { name: "Zur Historie" }).click();
  await page.getByTestId("previous").click();
  await page.getByTestId("previous").click();
  await expect(page.getByTestId("period-title")).toContainText("2. März 2026");
  await expect(page.getByTestId("total-pv").locator("dd")).toHaveText(/^6(,0+)?\s*kWh$/);
  await expect(page.getByTestId("sessions")).toContainText("Garage");
});

test("Umstellen und zurück", async ({ page, voltgate }) => {
  await voltgate.login(page, "#/addons/evcc-import");
  const api = voltgate.api(page);
  const shadow = () => api.get<ShadowStatus>("/api/v1/control/shadow");
  const stateOf = (n: number) => page.getByTestId(`step-${n}`);
  // `voltgate-addon dev` startet ohne Schattenbetrieb
  await api.put("/api/v1/control/settings", { dryRun: true });
  await openGuide(page);
  await expect(page.getByTestId("step-title")).toHaveText("voltgate einrichten");

  // Ohne Bestätigung gesperrt
  await openStep(page, 6);
  await expect(page.getByTestId("end-shadow").getByRole("button")).toBeDisabled();
  await page.getByRole("button", { name: "Zu Schritt 5" }).click();
  await page.getByRole("checkbox", { name: "evcc ist gestoppt und gesichert" }).click();
  await expect(stateOf(5)).toHaveAttribute("data-state", "done");

  // Umstellen mit Rückfrage
  await page.getByTestId("next").click();
  await page.getByTestId("end-shadow").click();
  await expect(page.getByText("Soll voltgate jetzt regeln?")).toBeVisible();
  await page.getByTestId("cancel-live").click();
  expect((await shadow()).dryRun).toBe(true);
  await page.getByTestId("end-shadow").click();
  await page.getByTestId("confirm-live").click();
  await expect(page.getByTestId("step-title")).toHaveText("24 Stunden beobachten");
  expect((await shadow()).dryRun).toBe(false);

  // Die Haken überstehen ein Neuladen
  await page.reload();
  await expect(stateOf(5)).toHaveAttribute("data-state", "done");
  await expect(stateOf(6)).toHaveAttribute("data-state", "done");

  // Schattenbetrieb an anderer Stelle eingeschaltet: Der Umstieg beginnt wieder bei Schritt 5
  await api.put("/api/v1/control/settings", { dryRun: true });
  await page.reload();
  await expect(stateOf(5)).toHaveAttribute("data-state", "open");
  await expect(stateOf(6)).toHaveAttribute("data-state", "locked");
});
