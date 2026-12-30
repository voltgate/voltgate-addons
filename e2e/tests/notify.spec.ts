// Benachrichtigung per Webhook: Die Wallbox des Simulators lädt im Modus „An“, bis das Auto voll ist;
// mit „Fertig: Nur einmal“ bekommt der Webhook genau ein `consumer.finished`, danach steht die Regel
// auf „Aus“. ntfy über „Gerät hinzufügen“: zufälliges Thema, „Neu generieren“, Testnachricht und Einordnen als Dienst
import type { AssetNotifications } from "@voltgate/sdk/schema";
import { startFakeReceiver, type FakeReceiver } from "../../addons/notify/test/fake-receiver.js";
import { CONTROL, expect, test } from "../helpers/fixtures.js";

/** Winterabend ohne PV; 1 s echte Zeit = 1 min Core-Zeit */
test.use({ setup: { addon: "notify", timeScale: 60, startTime: "2026-01-10T19:00:00+01:00" } });

let receiver: FakeReceiver | undefined;

test.afterEach(async () => {
  await receiver?.close();
  receiver = undefined;
});

test("Webhook: „Wallbox fertig“ mit „Nur einmal“ kommt genau einmal", async ({
  page,
  voltgate,
}) => {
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
  await api.createAsset({
    device: { type: "sim-charger", name: "Wallbox", config: { demandKwh: 1 } },
    function: "consumer",
    name: "Wallbox",
    switchable: true,
  });
  await api.put("/api/v1/control/settings", CONTROL);

  // Der Kanal nimmt Meldungen der Geräte an, das Addon hat ihn dem Core gemeldet
  const rules = "/api/v1/assets/wallbox/notifications";
  const notifications = () => api.get<AssetNotifications>(rules);
  await expect.poll(async () => (await notifications()).delivery).toBe("ready");
  await api.put(`${rules}/rules/finished`, { mode: "once" });

  // Modus „An“: die Wallbox lädt aus dem Netz, bis das Auto voll ist (1 kWh), und bleibt angesteckt
  await api.put("/api/v1/consumers/wallbox/mode", { mode: "on" });
  const finished = () =>
    receiver?.requests.filter(
      (r) => (r.body as { event?: string }).event === "consumer.finished",
    ) ?? [];
  await expect.poll(() => finished().length, { timeout: 45_000 }).toBe(1);
  const [request] = finished();
  expect(request).toMatchObject({ method: "POST", path: "/hook" });
  expect(request?.body).toMatchObject({ title: "Fertig", data: { consumer: "wallbox" } });
  expect((request?.body as { message: string }).message).toMatch(/^Wallbox fertig: /);
  expect((await notifications()).rules).toContainEqual({ kind: "finished", mode: "off" });

  // 5 weitere Minuten (5 s): Das volle Auto meldet nichts mehr, auch kein anderes Ereignis kam an
  await page.waitForTimeout(5_000);
  expect(finished()).toHaveLength(1);
  const others = receiver.requests.map((r) => (r.body as { event?: string }).event);
  expect(others.filter((event) => event?.startsWith("session."))).toEqual([]);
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
