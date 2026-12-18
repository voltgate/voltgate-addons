// Benachrichtigung per Webhook: Die Wallbox des Simulators lädt im Modus „An“, nach dem Abstecken meldet
// der Webhook das Ende der Sitzung (`session.ended`, Standard eingeschaltet)
import type { ConsumerDetail } from "@voltgate/sdk/schema";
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
  await api.createAsset({
    device: { type: "sim-grid", name: "Netzzähler" },
    function: "grid",
    name: "Netz",
  });
  await api.createAsset({
    device: { type: "sim-house", name: "Hauslast" },
    function: "consumer",
    name: "Haus",
  });
  // Geräte-Modell ab voltgate 0.7.0: geschaltet wird nur mit „Schalten erlauben“
  const { device: wallbox } = await api.createAsset({
    device: { type: "sim-charger", name: "Wallbox" },
    function: "consumer",
    name: "Wallbox",
    switchable: true,
  });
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
