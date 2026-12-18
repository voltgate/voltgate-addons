// Wetter (Open-Meteo) gegen einen lokalen Fake der API: Standort setzen, Gerät anlegen; die Unterzeile
// der Übersicht zeigt „Sonnig“ und die Quelle „Open-Meteo“ als Link
import {
  startFakeOpenMeteo,
  type FakeOpenMeteo,
} from "../../addons/open-meteo/test/fake-open-meteo.js";
import { expect, test } from "../helpers/fixtures.js";

test.use({ setup: { addon: "open-meteo", startTime: "2026-06-10T12:00:00+02:00" } });

let fake: FakeOpenMeteo | undefined;

test.afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

test("Übersicht zeigt das Wetter von Open-Meteo mit Quellenangabe", async ({ page, voltgate }) => {
  fake = await startFakeOpenMeteo();
  await voltgate.login(page);
  const api = voltgate.api(page);
  await api.put("/api/v1/settings/system", {
    ...{ latitude: 47.9873, longitude: 7.8829, timezone: "Europe/Berlin" },
  });
  await api.createDevice({
    ...{ addon: "open-meteo", type: "open-meteo-weather", name: "Wetter" },
    config: { apiUrl: fake.url },
  });
  await page.goto(`${voltgate.url}/#/overview`);
  const weather = page.locator('[slot="subtitle"]').getByTestId("weather");
  await expect(weather).toContainText("Sonnig, 17 °C");
  const source = weather.getByRole("link", { name: "Open-Meteo" });
  await expect(source).toHaveAttribute("href", "https://open-meteo.com/");
  expect(fake.state.requests[0]).toContain("latitude=47.9873");
});
