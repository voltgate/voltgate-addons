// `tibber-pulse` über den Worker-Harness: beide Zugänge in einem Typ, Pflichtfelder je Zugang,
// Erkennung beim Test ohne Probleme und die Alterung nach dem Manifest
import type { AddonManifest } from "@voltgate/sdk/schema";
import { createWorkerHarness, waitFor, type WorkerHarness } from "@voltgate/sdk/testing";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startFakeBridge, startFakeTibber } from "./fake-tibber.js";

const ADDON = resolve(import.meta.dirname, "..");
const MANIFEST = JSON.parse(
  readFileSync(resolve(ADDON, "voltgate-addon.json"), "utf8"),
) as AddonManifest;
const PULSE = MANIFEST.devices?.find((def) => def.type === "tibber-pulse");
const CLOSED = "http://127.0.0.1:9/gql";
const DETECTED = { provides: ["meter.power@1"], model: "Tibber Pulse" };

let harness: WorkerHarness | undefined;
const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  await harness?.stop();
  for (const close of closers.splice(0)) await close();
  harness = undefined;
});

describe("tibber-pulse", () => {
  it("liest über die Bridge und testet mit Modell", async () => {
    const bridge = await startFakeBridge({ power: 420 });
    closers.push(() => bridge.close());
    harness = await createWorkerHarness(ADDON);
    const config = {
      ...{ connection: "bridge", host: bridge.host, port: bridge.port },
      password: bridge.state.password,
    };
    expect(await harness.test("tibber-pulse", config)).toMatchObject({ ok: true, ...DETECTED });
    const pulse = await harness.device("tibber-pulse", config);
    await waitFor(() => pulse.values("meter.power@1").power);
    expect(pulse.values("meter.power@1")).toMatchObject({ power: 420 });
    expect(harness.problems).toEqual([]);
  });

  it("testet über die Cloud mit Modell", async () => {
    const fake = await startFakeTibber();
    closers.push(() => fake.close());
    harness = await createWorkerHarness(ADDON);
    const config = { connection: "cloud", token: fake.state.token, apiUrl: fake.url };
    expect(await harness.test("tibber-pulse", config)).toMatchObject({ ok: true, ...DETECTED });
    expect(harness.problems).toEqual([]);
  });

  it("verlangt je Zugang nur dessen Pflichtfelder", async () => {
    harness = await createWorkerHarness(ADDON);
    await expect(harness.device("tibber-pulse", { connection: "cloud" })).rejects.toMatchObject({
      details: { errors: { token: { code: "required" } } },
    });
    await expect(harness.device("tibber-pulse", {})).rejects.toMatchObject({
      details: { errors: { host: { code: "required" }, password: { code: "required" } } },
    });
    // Felder des anderen Zugangs sind ausgeblendet und werden nicht verlangt
    await expect(
      // Geschlossene lokale Adresse statt der echten Tibber-API
      harness.device("tibber-pulse", { connection: "cloud", token: "t", apiUrl: CLOSED }),
    ).resolves.toBeDefined();
  });

  it("gilt über beide Zugänge nach 30 s als veraltet (3 × pollInterval, mindestens 30 s)", () => {
    expect(PULSE).toMatchObject({ pollInterval: 2, recommended: true });
    expect(PULSE?.staleAfter).toBeUndefined();
    const poll = PULSE?.config?.fields.find((field) => field.key === "pollInterval");
    // Ohne staleAfter gilt im Core max(30 s, 3 × pollInterval); die Bridge erlaubt höchstens 10 s
    expect(poll).toMatchObject({ max: 10, visibleIf: { field: "connection", equals: "bridge" } });
  });

  it("ersetzt die Typen tibber-pulse-cloud und tibber-pulse-local", () => {
    expect(PULSE?.replaces).toEqual([
      { type: "tibber-pulse-cloud", provides: ["meter.power@1"], config: { connection: "cloud" } },
      { type: "tibber-pulse-local", provides: ["meter.power@1"], config: { connection: "bridge" } },
    ]);
  });
});
