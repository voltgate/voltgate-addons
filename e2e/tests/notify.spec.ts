// Benachrichtigung per Webhook: Die Wallbox des Simulators lädt im Modus „An“, nach dem Abstecken meldet
// der Webhook das Ende der Sitzung (`session.ended`, Standard eingeschaltet). ntfy über „Gerät
// hinzufügen“: zufälliges Thema, „Neu generieren“, Testnachricht und Einordnen als Dienst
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

test("ntfy: zufälliges Thema, neu generieren, Testnachricht und Dienst ohne Raum", async ({
  page,
  voltgate,
}) => {
  receiver = await startFakeReceiver();
  await voltgate.login(page, "#/devices/new");
  const dialog = page.getByRole("dialog", { name: "Gerät hinzufügen" });
  const makers = dialog.getByTestId("makers");
  await makers.getByRole("button", { name: "Benachrichtigungen" }).click();
  await makers
    .getByRole("group", { name: "Benachrichtigungen" })
    .getByRole("button", { name: "ntfy" })
    .click();

  // Schritt 2: Server vorbelegt, Thema zufällig; der Button erzeugt ein neues
  await expect(dialog.getByLabel("Server")).toHaveValue("https://ntfy.sh");
  const topic = dialog.getByLabel("Thema");
  await expect(topic).toHaveValue(/^voltgate-haus-[a-z0-9]{10}$/);
  const first = await topic.inputValue();
  await dialog.getByRole("button", { name: "Neu generieren" }).click();
  await expect(topic).toHaveValue(/^voltgate-haus-[a-z0-9]{10}$/);
  expect(await topic.inputValue()).not.toBe(first);
  const chosen = await topic.inputValue();

  // Testnachricht an den Fake-Server statt an ntfy.sh, mit dem gewählten Thema
  await dialog.getByLabel("Server").fill(receiver.url);
  await dialog.getByRole("button", { name: "Weiter" }).click();
  const body = () => receiver?.requests[0]?.body as { topic?: string } | undefined;
  await expect.poll(() => body()?.topic).toBe(chosen);

  // Schritt 3: Dienst ohne Funktion und Raum
  const form = dialog.getByTestId("asset-form");
  await expect(form.getByTestId("service-hint")).toBeVisible();
  await expect(form.getByRole("radio")).toHaveCount(0);
  await expect(form.getByLabel("Raum")).toHaveCount(0);
  await form.getByRole("button", { name: "Gerät anlegen" }).click();
  const assets = async () =>
    (await voltgate.api(page).get<{ assets: { function: string }[] }>("/api/v1/assets")).assets;
  await expect.poll(async () => (await assets()).map((a) => a.function)).toEqual(["service"]);
});
