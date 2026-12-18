import { createTestDeviceContext, FakeClock, flushPromises } from "@voltgate/sdk/testing";
import type { DeviceHandle } from "@voltgate/sdk/worker";
import { afterEach, describe, expect, it } from "vitest";
import { targetSoc, WAKE_UP_MS } from "../src/control.js";
import { essDevice, essGrid, modeKey, type EssConfig } from "../src/devices.js";
import { identify } from "../src/discover.js";
import { detectModel, firmwareBuild, parseHome } from "../src/readings.js";
import { startFakeEss, type FakeEss, type FakeEssOptions } from "./fake-lg-ess.js";

let fake: FakeEss | undefined;
const handles: DeviceHandle[] = [];

afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.stop?.();
  await fake?.close();
  fake = undefined;
});

type Ctx = ReturnType<typeof createTestDeviceContext>;

/** Wie nach dem Test mit Steuerung (bzw. nach der Übernahme der alten Typen) */
const PROVIDES = {
  ess: ["meter.power@1", "battery@1", "battery.control@1"],
  grid: ["meter.power@1"],
};

async function setup(options: FakeEssOptions, config: Partial<EssConfig> = {}) {
  fake = await startFakeEss(options);
  const clock = new FakeClock();
  const base = { host: fake.host, port: fake.port, password: fake.password, ...config };
  const create = async (type: "ess" | "grid", id = type, provides = PROVIDES[type]) => {
    const ctx = createTestDeviceContext({ id, clock, provides });
    const deviceType = type === "grid" ? essGrid : essDevice;
    const handle = await deviceType.create(ctx, base);
    handles.push(handle);
    return { ctx, handle };
  };
  return { fake, clock, create };
}

/** Wartet, bis `count` Abfragen fertig sind (echte HTTPS-Anfragen an den Fake) */
async function settle(ctx: Ctx, count = 1) {
  for (let i = 0; i < 500 && ctx.statuses.length < count; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    await flushPromises();
  }
}

describe("LG ESS: Antwort von essinfo/home", () => {
  it("Home 8/10: Strings in W, Vorzeichen aus direction.*", () => {
    const body = {
      statistics: {
        ...{ pcs_pv_total_power: "3200", grid_power: "800", batconv_power: "1500" },
        bat_user_soc: "61.5",
      },
      direction: { is_grid_selling_: "1", is_battery_discharging_: "0" },
    };
    expect(parseHome("home-8-10", body)).toEqual({
      pv: 3200,
      grid: -800,
      battery: -1500,
      soc: 61.5,
    });
    const buying = { ...body.direction, is_grid_selling_: "0", is_battery_discharging_: "1" };
    expect(parseHome("home-8-10", { ...body, direction: buying })).toMatchObject({
      grid: 800,
      battery: 1500,
    });
    expect(detectModel(body)).toBe("home-8-10");
  });

  it("Home 15: ganze Zahlen in 100 W", () => {
    const body = {
      statistics: {
        ...{ pv_total_power_01kW: 32, grid_power_01kW: 8, batt_conv_power_01kW: 15 },
        bat_user_soc: 61,
      },
      direction: { is_grid_selling_: 0, is_battery_discharging_: 1 },
    };
    expect(parseHome("home-15", body)).toEqual({ pv: 3200, grid: 800, battery: 1500, soc: 61 });
    expect(detectModel(body)).toBe("home-15");
    expect(() => parseHome("home-8-10", body)).toThrow(/grid_power missing \(is it a Home 15\?\)/);
  });

  it("liest den Build aus pms_version", () => {
    expect(firmwareBuild("10.10.7430")).toBe(7430);
    expect(firmwareBuild("LG.10.10.7429 ")).toBe(7429);
    expect(firmwareBuild("beta")).toBeNull();
  });

  it("bildet die Modi auf backup_soc ab", () => {
    const limits = { minSoc: 20, maxSoc: 95 };
    expect(targetSoc("hold", 55.4, limits)).toBe(56);
    expect(targetSoc("hold", 100, limits)).toBe(100);
    expect(targetSoc("charge", 55, limits)).toBe(95);
    expect(targetSoc("normal", 55, limits)).toBe(20);
  });
});

describe("LG ESS: Geräte am HTTPS-Fake", () => {
  it.each(["home-8-10", "home-15"] as const)("%s meldet PV, Batterie und Netz", async (model) => {
    const { create } = await setup({ model });
    const ess = await create("ess");
    const grid = await create("grid");
    await ess.handle.start?.();
    await grid.handle.start?.();
    await settle(ess.ctx);
    await settle(grid.ctx);
    expect(ess.ctx.latest("meter.power@1")).toEqual({ power: 4000 });
    expect(ess.ctx.latest("battery@1")).toEqual({ soc: 55, power: -1000 });
    expect(ess.ctx.latest("battery.control@1")).toEqual({ mode: "normal" });
    expect(grid.ctx.latest("meter.power@1")).toEqual({ power: -1500 });
  });

  it("teilt sich Anmeldung und Abfrage zwischen PV/Batterie und Netzzähler", async () => {
    const { fake, create } = await setup({ model: "home-8-10" });
    const ess = await create("ess");
    const grid = await create("grid");
    await Promise.all([ess.handle.start?.(), grid.handle.start?.()]);
    await settle(ess.ctx);
    await settle(grid.ctx);
    expect(fake.state.logins).toBe(1);
    expect(fake.state.requests.filter((r) => r.endsWith("essinfo/home"))).toHaveLength(1);
  });

  it("meldet sich nach HTTP 405 neu an", async () => {
    const { fake, clock, create } = await setup({ model: "home-8-10" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    fake.expireSession();
    fake.state.pv = 2500;
    clock.advance(5000);
    await settle(ctx, 2);
    expect(ctx.statuses.map((s) => s.state)).toEqual(["ok", "ok"]);
    expect(ctx.latest("meter.power@1")).toEqual({ power: 2500 });
    expect(fake.state.logins).toBe(2);
  });

  it("wartet nach einer gescheiterten Anmeldung (Backoff)", async () => {
    const { fake, clock, create } = await setup(
      { model: "home-8-10" },
      { password: "falsch", pollInterval: 1 },
    );
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    expect(ctx.statuses[0]).toMatchObject({
      state: "error",
      message: expect.stringMatching(/Login failed/),
    });
    clock.advance(1000);
    await settle(ctx, 2);
    expect(ctx.statuses[1]?.message).toMatch(/Login paused/);
    expect(fake.state.logins).toBe(1);
    clock.advance(1000);
    await settle(ctx, 3);
    expect(fake.state.logins).toBe(2);
  });

  it("steuert die Batterie mit backup_soc, nach hold 10 s lang 100 %", async () => {
    const { fake, clock, create } = await setup({ model: "home-8-10" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    await handle.command?.("battery.control@1", "setMode", { mode: "hold" });
    await handle.command?.("battery.control@1", "setMode", { mode: "charge" });
    await handle.command?.("battery.control@1", "setMode", { mode: "hold" });
    await handle.command?.("battery.control@1", "setMode", { mode: "normal" });
    expect(fake.state.backupSoc).toEqual([56, 95, 56, 100]);
    expect(ctx.latest("battery.control@1")).toEqual({ mode: "normal" });
    expect(ctx.kvData.get(modeKey("ess"))).toBe("normal");
    clock.advance(WAKE_UP_MS);
    await settle(ctx, 99);
    expect(fake.state.backupSoc).toEqual([56, 95, 56, 100, 20]);
  });

  it("steuert erst ab Firmware-Build 7430", async () => {
    const { create } = await setup({ model: "home-15", pmsVersion: "10.10.7429" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    expect(ctx.published.some((p) => p.capability === "battery.control@1")).toBe(false);
    await expect(
      handle.command?.("battery.control@1", "setMode", { mode: "hold" }),
    ).rejects.toThrow(/7430/);
    expect(await handle.test?.()).toEqual({
      ok: true,
      message: {
        key: "lg-ess.test.okNoControl",
        params: { firmware: "10.10.7429", model: "LG ESS Home 15" },
      },
      provides: ["meter.power@1", "battery@1"],
      model: "LG ESS Home 15",
      details: expect.objectContaining({ controllable: false }) as unknown,
    });
  });

  it("steuert ohne battery.control@1 in ctx.provides nicht, auch mit passender Firmware", async () => {
    const { create } = await setup({ model: "home-8-10" });
    const { ctx, handle } = await create("ess", "ess", ["meter.power@1", "battery@1"]);
    await handle.start?.();
    await settle(ctx);
    expect(ctx.latest("battery@1")).toEqual({ soc: 55, power: -1000 });
    expect(ctx.published.some((p) => p.capability === "battery.control@1")).toBe(false);
    await expect(
      handle.command?.("battery.control@1", "setMode", { mode: "hold" }),
    ).rejects.toThrow(/7430/);
  });

  it.each([
    ["home-8-10", "LG ESS Home 8/10"],
    ["home-15", "LG ESS Home 15"],
  ] as const)("erkennt im Test %s mit einem Typ", async (model, name) => {
    const { create } = await setup({ model });
    const { handle } = await create("ess");
    expect(await handle.test?.()).toMatchObject({ ok: true, provides: PROVIDES.ess, model: name });
    const grid = await create("grid");
    expect(await grid.handle.test?.()).toMatchObject({
      ok: true,
      message: { key: "lg-ess.test.ok" },
      provides: PROVIDES.grid,
      model: "LG ESS",
    });
  });

  it("meldet im Test ein falsches Passwort", async () => {
    await setup({ model: "home-15" });
    const badPassword = await essGrid.create(createTestDeviceContext(), {
      ...{ host: fake!.host, port: fake!.port },
      password: "x",
    });
    handles.push(badPassword);
    expect(await badPassword.test?.()).toMatchObject({
      ok: false,
      message: { key: "lg-ess.test.auth" },
    });
  });

  it("lehnt ohne insecureTls das selbstsignierte Zertifikat ab", async () => {
    const { create } = await setup({ model: "home-8-10" }, { insecureTls: false });
    const { handle } = await create("ess");
    const result = await handle.test?.();
    expect(result).toMatchObject({ ok: false, message: { key: "lg-ess.test.failed" } });
    expect(String(result?.message.params?.error)).toMatch(/certificate/);
  });
});

describe("LG ESS: Discovery", () => {
  it("erkennt _pmsctrl._tcp als ESS mit Host", () => {
    const service = {
      ...{ name: "LGE_ESS-ABC", type: "_pmsctrl._tcp", host: "ess.local" },
      ...{ addresses: ["192.168.1.40"], port: 443, txt: {} },
    };
    expect(identify(service)).toEqual({
      type: "lg-ess",
      name: "LGE_ESS-ABC",
      host: "192.168.1.40",
      config: { host: "192.168.1.40" },
      details: { service: "LGE_ESS-ABC" },
    });
  });
});
