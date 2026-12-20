// Das Addon als Ganzes über den Worker-Harness: Erkennung beim Test ohne Probleme
import { createWorkerHarness, waitFor, type WorkerHarness } from "@voltgate/sdk/testing";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BULB_ANSWER, plugAnswer, startFakeTdp, type FakeTdp } from "./fake-tdp.js";
import { startFakeTapo, type FakeTapo } from "./fake-tapo.js";

// Ziele und Port des Probes zeigen auf den UDP-Fake; Reverse-DNS ohne Treffer
const net = vi.hoisted(() => ({ port: 0 }));
vi.mock("../src/net.js", () => ({
  get TDP_PORT() {
    return net.port;
  },
  broadcastTargets: () => ["127.0.0.1"],
  reverseName: async () => undefined,
}));

const ADDON = resolve(import.meta.dirname, "..");
let harness: WorkerHarness | undefined;
let fake: FakeTapo | undefined;
let tdp: FakeTdp | undefined;

afterEach(async () => {
  await harness?.stop();
  await fake?.close();
  await tdp?.close();
  harness = fake = tdp = undefined;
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

describe("Tapo-Discovery im Worker-Harness", () => {
  it("liefert Funde, die das Schema bestehen", async () => {
    tdp = await startFakeTdp([plugAnswer(), BULB_ANSWER]);
    net.port = tdp.port;
    harness = await createWorkerHarness(ADDON);
    const found = harness.scan();
    const replies = () => tdp?.replies ?? 0;
    await waitFor(() => replies() >= 2);
    await new Promise((resolve) => setTimeout(resolve, 30));
    harness.clock.advance(4_000);
    expect(await found).toEqual([
      expect.objectContaining({ type: "tapo-plug", name: "Tapo P110", host: "192.168.178.117" }),
    ]);
    expect(harness.problems).toEqual([]);
  });
});
