// Das Addon als Ganzes über den Worker-Harness: Erkennung beim Test ohne Probleme
import { createWorkerHarness, type WorkerHarness } from "@voltgate/sdk/testing";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startFakeEss, type FakeEss } from "./fake-lg-ess.js";

const ADDON = resolve(import.meta.dirname, "..");
let harness: WorkerHarness | undefined;
let fake: FakeEss | undefined;

afterEach(async () => {
  await harness?.stop();
  await fake?.close();
  harness = fake = undefined;
});

describe("LG ESS im Worker-Harness", () => {
  it("liefert provides und model für ESS und Netzzähler ohne Probleme", async () => {
    fake = await startFakeEss({ model: "home-15", pmsVersion: "10.10.7429" });
    harness = await createWorkerHarness(ADDON);
    const config = { host: fake.host, port: fake.port, password: fake.password };
    expect(await harness.test("lg-ess", config)).toMatchObject({
      ok: true,
      provides: ["meter.power@1", "battery@1"],
      model: "LG ESS Home 15",
    });
    expect(await harness.test("lg-ess-grid", config)).toMatchObject({
      ok: true,
      provides: ["meter.power@1"],
      model: "LG ESS",
    });
    expect(harness.problems).toEqual([]);
  });
});
