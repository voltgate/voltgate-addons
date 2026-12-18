import { createTestDeviceContext, flushPromises } from "@voltgate/sdk/testing";
import { afterEach, describe, expect, it } from "vitest";
import { GoeClient, GoeError } from "../src/client.js";
import { commandValues, goeCharger, testConnection } from "../src/devices.js";
import { chargerStatus, isEnabled, parseStatus, phasesOf } from "../src/readings.js";
import { startFakeGoe, type FakeGoe, type FakeGoeOptions } from "./fake-goe.js";

let fake: FakeGoe | undefined;

afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

async function deviceFor(options: FakeGoeOptions = {}) {
  fake = await startFakeGoe(options);
  const provides = ["charger@1", "charger.phases@1", "meter.power@1"];
  const ctx = createTestDeviceContext({ type: "goe-charger", provides });
  const handle = await goeCharger.create(ctx, { host: fake.host, port: fake.port });
  return { ctx, handle, fake };
}

/** Wartet auf `count` Abfragen (echte HTTP-Anfragen an den Fake) */
async function settle(ctx: ReturnType<typeof createTestDeviceContext>, count = 1) {
  for (let i = 0; i < 200 && ctx.statuses.length < count; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    await flushPromises();
  }
}

describe("go-e: Erkennung", () => {
  it("meldet Phasen nur mit charger.phases@1 in ctx.provides", async () => {
    fake = await startFakeGoe();
    const ctx = createTestDeviceContext({ provides: ["charger@1", "meter.power@1"] });
    const handle = await goeCharger.create(ctx, { host: fake.host, port: fake.port });
    await handle.start?.();
    await settle(ctx);
    expect(ctx.latest("charger@1")).not.toEqual({});
    expect(ctx.published.some((entry) => entry.capability === "charger.phases@1")).toBe(false);
    expect(await testConnection(new GoeClient({ host: fake.host, port: fake.port }))).toMatchObject(
      {
        provides: ["charger@1", "charger.phases@1", "meter.power@1"],
        model: "go-eCharger",
      },
    );
    await handle.stop?.();
  });
});

describe("go-e: Abbildung der Schlüssel", () => {
  it("bildet car auf den Ladestatus ab", () => {
    expect([0, 1, 2, 3, 4, 5, null].map(chargerStatus)).toEqual([
      "error",
      "idle",
      "charging",
      "connected",
      "complete",
      "error",
      "error",
    ]);
  });

  it("leitet Freigabe und Phasen aus frc/alw und psm/pnp ab", () => {
    expect(isEnabled({ frc: 2, alw: false })).toBe(true);
    expect(isEnabled({ frc: 1, alw: true })).toBe(false);
    expect(isEnabled({ frc: 0, alw: true })).toBe(true);
    expect(phasesOf({ psm: 1 })).toBe(1);
    expect(phasesOf({ psm: 2 })).toBe(3);
    expect(phasesOf({ psm: 0, pnp: 1 })).toBe(1);
    expect(phasesOf({ pnp: 3 })).toBeNull();
  });

  it("liest Leistung aus nrg[11], Ströme aus nrg[4..6] und die Energie aus eto", () => {
    const nrg = [230, 231, 229, 0, 10, 10, 10, 2300, 2310, 2290, 0, 6900, 1, 1, 1, 0];
    const status = { car: 2, frc: 0, alw: true, amp: 10, mca: 6, ama: 16, psm: 2, nrg, eto: 1234 };
    expect(parseStatus(status)).toEqual({
      charger: { status: "charging", enabled: true, current: 10, minCurrent: 6, maxCurrent: 16 },
      phases: 3,
      meter: { power: 6900, energyImport: 1234, currents: [10, 10, 10] },
    });
    expect(() => parseStatus({ ...status, nrg: [] })).toThrow(/nrg/);
  });

  it("übersetzt Befehle in frc, amp und psm", () => {
    expect(commandValues("charger@1", "enable", { enabled: true })).toEqual({ frc: 2 });
    expect(commandValues("charger@1", "enable", { enabled: false })).toEqual({ frc: 1 });
    expect(commandValues("charger@1", "setCurrent", { current: 9.6 })).toEqual({ amp: 10 });
    expect(commandValues("charger.phases@1", "setPhases", { phases: 1 })).toEqual({ psm: 1 });
    expect(commandValues("charger.phases@1", "setPhases", { phases: 3 })).toEqual({ psm: 2 });
    expect(() => commandValues("charger.phases@1", "setPhases", { phases: 2 })).toThrow();
  });
});

describe("go-e: Gerät am Fake", () => {
  it("meldet die Zustände von „Auto ab“ über „lädt“ bis „fertig“", async () => {
    const { ctx, handle, fake } = await deviceFor();
    await handle.start?.();
    await settle(ctx);
    expect(ctx.latest("charger@1")).toMatchObject({ status: "idle", enabled: true });
    fake.plugIn();
    await handle.command?.("charger@1", "setCurrent", { current: 8 });
    expect(ctx.latest("charger@1")).toMatchObject({ status: "charging", current: 8 });
    expect(ctx.latest("meter.power@1").power).toBe(8 * 230 * 3);
    expect(ctx.latest("charger.phases@1")).toEqual({ phases: 3 });
    fake.finish();
    await handle.command?.("charger@1", "enable", { enabled: false });
    expect(ctx.latest("charger@1")).toMatchObject({ status: "complete", enabled: false });
    await handle.stop?.();
  });

  it("setzt frc, amp und psm JSON-kodiert über /api/set", async () => {
    const { ctx, handle, fake } = await deviceFor();
    await handle.start?.();
    await settle(ctx);
    fake.plugIn();
    await handle.command?.("charger@1", "enable", { enabled: true });
    await handle.command?.("charger.phases@1", "setPhases", { phases: 1 });
    await handle.command?.("charger@1", "setCurrent", { current: 12 });
    expect(fake.state.requests.filter((r) => r.startsWith("/api/set"))).toEqual([
      "/api/set?frc=2",
      "/api/set?psm=1",
      "/api/set?amp=12",
    ]);
    expect(ctx.latest("charger.phases@1")).toEqual({ phases: 1 });
    expect(ctx.latest("meter.power@1").power).toBe(12 * 230);
    await handle.stop?.();
  });

  it("meldet abgelehnte Schlüssel („key not allowed“) als Fehler", async () => {
    const { handle, fake } = await deviceFor({ phaseSwitch: false });
    await expect(handle.command?.("charger.phases@1", "setPhases", { phases: 1 })).rejects.toThrow(
      "go-e rejected psm: key not allowed",
    );
    await expect(handle.command?.("charger@1", "setCurrent", { current: 40 })).rejects.toThrow(
      "value out of range",
    );
    const client = new GoeClient({ host: fake.host, port: fake.port });
    await expect(client.set({ fna: "x" })).rejects.toBeInstanceOf(GoeError);
  });

  it("meldet ohne psm keine Phasen und ohne HTTP-API v2 einen Hinweis", async () => {
    const { ctx, handle, fake } = await deviceFor({ phaseSwitch: false });
    await handle.start?.();
    await settle(ctx);
    expect(ctx.published.some((entry) => entry.capability === "charger.phases@1")).toBe(false);
    const client = new GoeClient({ host: fake.host, port: fake.port });
    expect(await testConnection(client)).toMatchObject({
      message: {
        key: "goe.test.okFixedPhases",
        params: { model: "go-eCharger", serial: "123456", fw: "56.8" },
      },
      provides: ["charger@1", "meter.power@1"],
      model: "go-eCharger",
    });
    await handle.stop?.();
    await fake.close();
    const off = await startFakeGoe({ apiV2: false });
    const result = await testConnection(new GoeClient({ host: off.host, port: off.port }));
    expect(result).toMatchObject({ ok: false, message: { key: "goe.test.apiOff" } });
    await off.close();
  });
});
