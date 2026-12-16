// Benachrichtigung per Webhook: Die Wallbox des Simulators lädt im Modus „An“, nach dem Abstecken meldet
// der Webhook das Ende der Sitzung (`session.ended`, Standard eingeschaltet)
import type { ConsumerDetail } from "@voltgate/sdk/schema";
import { siteNode } from "@voltgate/sdk/testing/playwright";
import { startFakeReceiver, type FakeReceiver } from "../../addons/notify/test/fake-receiver.js";
import { CONTROL, expect, test } from "../helpers/fixtures.js";

/** Winterabend ohne PV; 1 s echte Zeit = 1 min Core-Zeit */
test.use({ setup: { addon: "notify", timeScale: 60, startTime: "2026-01-10T19:00:00+01:00" } });

let receiver: FakeReceiver | undefined;

test.afterEach(async () => {
  await receiver?.close();
  receiver = undefined;
});

test("Webhook: Ende der Ladesitzung wird gemeldet", async ({ page, voltgate }) => {
  receiver = await startFakeReceiver();
  await voltgate.login(page);
  const api = voltgate.api(page);
  const webhook = `${receiver.url}/hook`;
  await api.createDevice({
    addon: "notify",
    type: "notify-webhook",
    name: "Webhook",
    config: { url: webhook },
  });
  const grid = await api.createDevice({ type: "sim-grid", name: "Netzzähler" });
  const house = await api.createDevice({ type: "sim-house", name: "Hauslast" });
  const wallbox = await api.createDevice({ type: "sim-charger", name: "Wallbox" });
  await api.setSite([
    siteNode("netz", "grid", grid, "meter.power@1"),
    siteNode("haus", "consumer", house, "meter.power@1"),
    siteNode("wallbox", "consumer", wallbox, "charger@1"),
  ]);
  await api.put("/api/v1/control/settings", CONTROL);

  // Modus „An“: die Wallbox lädt aus dem Netz
  await api.put("/api/v1/consumers/wallbox/mode", { mode: "on" });
  const power = async () =>
    (await api.get<ConsumerDetail>("/api/v1/consumers/wallbox")).consumer.power;
  await expect.poll(power, { timeout: 30_000 }).toBeGreaterThan(0);

  // Abstecken beendet die Sitzung; der Webhook bekommt das Ereignis
  await api.post(`/api/v1/addons/simulator/routes/charger/${wallbox}`, { connected: false });
  const events = () => receiver?.requests.map((r) => (r.body as { event?: string }).event) ?? [];
  await expect.poll(events, { timeout: 30_000 }).toContain("session.ended");
  expect(receiver.requests.find((r) => r.path === "/hook")?.method).toBe("POST");
});
