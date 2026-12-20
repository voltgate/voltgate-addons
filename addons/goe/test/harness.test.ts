// Das Addon als Ganzes über den öffentlichen Worker-Harness: Manifest, Config-Prüfung, Datenpunkte
import { createWorkerHarness, waitFor, type WorkerHarness } from "@voltgate/sdk/testing";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startFakeGoe, type FakeGoe } from "./fake-goe.js";

const ADDON = resolve(import.meta.dirname, "..");
let harness: WorkerHarness | undefined;
let fake: FakeGoe | undefined;

afterEach(async () => {
  await harness?.stop();
  await fake?.close();
  harness = fake = undefined;
});

describe("go-e im Worker-Harness", () => {
  it("meldet Ladestatus und Leistung und schaltet über charger@1", async () => {
    fake = await startFakeGoe();
    fake.plugIn();
    harness = await createWorkerHarness(ADDON);
    const charger = await harness.device("goe-charger", { host: fake.host, port: fake.port });
    await waitFor(() => charger.values("charger@1").status);
    expect(charger.status).toEqual({ state: "ok", message: null });
    expect(charger.values("charger.phases@1")).toMatchObject({ phases: 3 });
    await charger.command("charger@1", "setCurrent", { current: 10 });
    await charger.command("charger@1", "enable", { enabled: true });
    await waitFor(() => fake?.state.frc === 2 && fake.state.amp === 10);
    expect(harness.problems).toEqual([]);
  });

  it("liefert beim Test provides und model ohne Probleme", async () => {
    fake = await startFakeGoe({ phaseSwitch: false });
    harness = await createWorkerHarness(ADDON);
    expect(await harness.test("goe-charger", { host: fake.host, port: fake.port })).toMatchObject({
      ok: true,
      provides: ["charger@1", "meter.power@1"],
      model: "go-eCharger",
    });
    expect(harness.problems).toEqual([]);
  });

  it("erkennt einen mDNS-Treffer ohne Probleme", async () => {
    harness = await createWorkerHarness(ADDON);
    const device = await harness.identify({
      ...{ name: "go-eCharger_254657", type: "_go-e_go-echarger._tcp" },
      ...{ host: "go-echarger_254657.local", addresses: ["192.168.178.50"], port: 80 },
      txt: { serial: "254657", friendly_name: "go-eCharger_254657", devicetype: "go-eCharger_V4" },
    });
    expect(device).toMatchObject({ type: "goe-charger", config: { host: "192.168.178.50" } });
    expect(harness.problems).toEqual([]);
  });

  it("prüft die Config wie der Core", async () => {
    harness = await createWorkerHarness(ADDON);
    await expect(harness.device("goe-charger", {})).rejects.toMatchObject({
      code: "settings-invalid",
      details: { errors: { host: { code: "required" } } },
    });
  });
});
