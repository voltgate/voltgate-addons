// evcc-Import über die Seite des Addons: Fixture hochladen, Zuordnung, Vorschau, Import, Historie
import type { SessionList } from "@voltgate/sdk/schema";
import { siteNode } from "@voltgate/sdk/testing/playwright";
import { resolve } from "node:path";
import { ADDONS_DIR, expect, test } from "../helpers/fixtures.js";

const FIXTURE = resolve(ADDONS_DIR, "evcc-import/test/fixtures/evcc.db");
/** Zwei Tage nach den Daten der Fixture (2026-03-01 und -02), Mittag in Berlin */
test.use({ setup: { addon: "evcc-import", startTime: "2026-03-04T11:00:00.000Z" } });

test("evcc-Import: Fixture hochladen, Zuordnung bestätigen, importieren, in der Historie sehen", async ({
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
  await api.put("/api/v1/settings/system", { timezone: "Europe/Berlin" });
  const node = (
    id: string,
    name: string,
    type: "grid" | "consumer",
    device: string,
    cap: string,
  ) => ({
    ...siteNode(id, type, device, cap),
    name,
  });
  await api.setSite([
    node("netz", "Netz", "grid", ids.grid, "meter.power@1"),
    node("garage", "Garage", "consumer", ids.garage, "charger@1"),
    node("heizstab", "Heizstab", "consumer", ids.heater, "switch@1"),
  ]);

  // `voltgate-addon dev` hat das Addon mit beiden Berechtigungen installiert und aktiviert
  // (Seite des Addons unter „Addons“, voltgate ab 0.6.0)
  await expect(page.getByTestId("state")).toHaveText("Läuft");

  // Seite: Anleitung, Upload, Zuordnung nach Namen
  // Mobil steht die Seite unter „Mehr“ (voltgate ab 0.6.0)
  if (test.info().project.name === "mobile") await page.getByRole("link", { name: "Mehr" }).click();
  await page.getByRole("link", { name: "evcc-Import" }).filter({ visible: true }).click();
  await expect(page.getByText("scp pi:/var/lib/evcc/evcc.db .")).toBeVisible();
  await page.getByLabel("evcc.db auswählen").setInputFiles(FIXTURE);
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
