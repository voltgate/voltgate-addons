// Das Addon als Ganzes über den Worker-Harness: Erkennung beim Test ohne Probleme
import { createWorkerHarness, type WorkerHarness } from "@voltgate/sdk/testing";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startFakeTapo, type FakeTapo } from "./fake-tapo.js";

const ADDON = resolve(import.meta.dirname, "..");
let harness: WorkerHarness | undefined;
let fake: FakeTapo | undefined;

afterEach(async () => {
  await harness?.stop();
  await fake?.close();
  harness = fake = undefined;
});

describe("Tapo im Worker-Harness", () => {
  it.each([
    ["P110", ["switch@1", "meter.power@1"]],
    ["P100", ["switch@1"]],
  ] as const)("%s: provides und model ohne Probleme", async (model, provides) => {
    fake = await startFakeTapo({ protocol: "KLAP", model });
    harness = await createWorkerHarness(ADDON);
    const config = {
      ...{ host: fake.host, port: fake.port },
      ...{ email: "user@example.com", password: "geheim" },
    };
    expect(await harness.test("tapo-plug", config)).toMatchObject({
      ok: true,
      provides,
      model: `Tapo ${model}`,
    });
    expect(harness.problems).toEqual([]);
  });
});
