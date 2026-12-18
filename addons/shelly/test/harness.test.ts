// Das Addon als Ganzes über den Worker-Harness: Erkennung beim Test, Ersatz von `shelly-meter`
import { createWorkerHarness, waitFor, type WorkerHarness } from "@voltgate/sdk/testing";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startFakeShelly, type FakeShelly } from "./fake-shelly.js";

const ADDON = resolve(import.meta.dirname, "..");
let harness: WorkerHarness | undefined;
let fake: FakeShelly | undefined;

afterEach(async () => {
  await harness?.stop();
  await fake?.close();
  harness = fake = undefined;
});

describe("Shelly im Worker-Harness", () => {
  it("erkennt beim Test eine Steckdose und einen Zähler, ohne Probleme", async () => {
    harness = await createWorkerHarness(ADDON);
    fake = await startFakeShelly({ gen: 2 });
    const plug = await harness.test("shelly", { host: fake.host, port: fake.port });
    expect(plug).toMatchObject({ ok: true, provides: ["switch@1", "meter.power@1"] });
    await fake.close();
    fake = await startFakeShelly({ gen: 2, kind: "em" });
    const meter = await harness.test("shelly", { host: fake.host, port: fake.port });
    expect(meter).toMatchObject({ ok: true, provides: ["meter.power@1"], model: "Shelly Pro 3EM" });
    expect(harness.problems).toEqual([]);
  });

  it("liest eine Verbindung mit provides aus dem Test (nur messen)", async () => {
    harness = await createWorkerHarness(ADDON);
    fake = await startFakeShelly({ gen: 2, kind: "em", load: 2500 });
    const config = { host: fake.host, port: fake.port };
    const meter = await harness.device("shelly", config, undefined, {
      provides: ["meter.power@1"],
    });
    await waitFor(() => meter.values("meter.power@1").power);
    expect(meter.values("meter.power@1")).toMatchObject({ power: 2500 });
    expect(fake.state.requests).not.toContain("Switch.GetStatus");
    expect(harness.problems).toEqual([]);
  });
});
