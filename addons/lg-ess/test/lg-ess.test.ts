import {
  createTestDeviceContext,
  createTestLogger,
  FakeClock,
  flushPromises,
} from "@voltgate/sdk/testing";
import type { DeviceHandle } from "@voltgate/sdk/worker";
import { afterEach, describe, expect, it } from "vitest";
import { limitsOf, modeOf, targetOf, validLimits, WAKE_UP_MS, wakeKey } from "../src/control.js";
import {
  essDevice,
  essGrid,
  legacyModeKey,
  SETTINGS_INTERVAL_MS,
  type EssConfig,
} from "../src/devices.js";
import { identify } from "../src/discover.js";
import { EssHttp } from "../src/http.js";
import { detectModel, firmwareBuild, parseHome, phasesOf, systemInfoOf } from "../src/readings.js";
import { EssSession, LOGIN_PATH } from "../src/session.js";
import { FAKE_SERIAL, startFakeEss, type FakeEss, type FakeEssOptions } from "./fake-lg-ess.js";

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
  const create = async (
    type: "ess" | "grid",
    id = type,
    provides = PROVIDES[type],
    kv: Record<string, unknown> = {},
  ) => {
    const ctx = createTestDeviceContext({ id, clock, provides });
    for (const [key, value] of Object.entries(kv)) ctx.kvData.set(key, value);
    const deviceType = type === "grid" ? essGrid : essDevice;
    const handle = await deviceType.create(ctx, base);
    handles.push(handle);
    return { ctx, handle };
  };
  return { fake, clock, create };
}

/** Wartet, bis `done` gilt (echte HTTPS-Anfragen an den Fake) */
async function until(done: () => boolean) {
  for (let i = 0; i < 500 && !done(); i++) {
    await new Promise((resolve) => setImmediate(resolve));
    await flushPromises();
  }
  expect(done()).toBe(true);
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

  it("liest aus der Systeminfo nur Firmware, Wechselrichter und Kapazität", () => {
    const version = { pms_version: "10.10.7480" };
    const pms = { model: "D008KE1N211", serialno: FAKE_SERIAL };
    expect(systemInfoOf({ version, pms, batt: { capacity: 142 } })).toEqual({
      ...{ version: "10.10.7480", inverter: "D008KE1N211", batteryCapacity: "142" },
    });
    expect(systemInfoOf({ version, pms: { model: "x".repeat(50) }, batt: null })).toEqual({
      ...{ version: "10.10.7480", inverter: "x".repeat(40) },
    });
    expect(systemInfoOf({ version, pms: { model: {} } })).toEqual({ version: "10.10.7480" });
    expect(() => systemInfoOf({ pms })).toThrow(/version missing/);
  });

  it("kennt die Phasen nur für Home 8 und Home 10", () => {
    expect(["D008KE1N211", "D010KE1N211"].map(phasesOf)).toEqual([3, 3]);
    expect(["D005KE1N211", "D015KE1N211", "", undefined].map(phasesOf)).toEqual(
      Array(4).fill(null),
    );
  });

  it("bildet die Modi auf feste Zielwerte ab; nur „laden“ lädt aus dem Netz", () => {
    const limits = { minSoc: 20, maxSoc: 95 };
    expect(targetOf("hold", 55.4, limits)).toEqual({ backupSoc: 56, autocharge: false });
    expect(targetOf("hold", 100, limits)).toEqual({ backupSoc: 100, autocharge: false });
    expect(targetOf("hold", 10, limits)).toEqual({ backupSoc: 21, autocharge: false });
    expect(targetOf("charge", 55, limits)).toEqual({ backupSoc: 95, autocharge: true });
    expect(targetOf("normal", 55, limits)).toEqual({ backupSoc: 20, autocharge: false });
  });

  it("leitet den Modus aus den Einstellungen des ESS ab", () => {
    const limits = { minSoc: 20, maxSoc: 95 };
    const mode = (backup: boolean, backupSoc: number, autocharge: boolean) =>
      modeOf({ backup, backupSoc, autocharge }, limits);
    expect(mode(true, 100, true)).toBe("charge");
    expect(mode(false, 80, false)).toBe("normal");
    expect(mode(true, 20, false)).toBe("normal");
    expect(mode(true, 21, false)).toBe("hold");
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
    const phases = model === "home-8-10" ? { phases: 3 } : {};
    expect(ess.ctx.latest("battery@1")).toEqual({
      ...{ soc: 55, power: -1000, reserveSoc: 20 },
      ...phases,
    });
    expect(ess.ctx.latest("battery.control@1")).toEqual({ mode: "normal" });
    expect(grid.ctx.latest("meter.power@1")).toEqual({ power: -1500 });
  });

  it("meldet minSoc aus der Config als Reserve; eine geänderte Config folgt", async () => {
    const { create } = await setup({ model: "home-8-10" }, { minSoc: 30 });
    const ess = await create("ess");
    await ess.handle.start?.();
    await settle(ess.ctx);
    expect(ess.ctx.latest("battery@1")).toMatchObject({ reserveSoc: 30 });
    await ess.handle.stop?.();
    // Neue Config = neues Gerät (der Core legt es nach dem Speichern neu an)
    await fake?.close();
    const changed = await setup({ model: "home-8-10" }, { minSoc: 15 });
    const again = await changed.create("ess");
    await again.handle.start?.();
    await settle(again.ctx);
    expect(again.ctx.latest("battery@1")).toMatchObject({ reserveSoc: 15 });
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

  it("schreibt je Modus feste Zielwerte und meldet den Modus vom Gerät", async () => {
    const { fake, create } = await setup({ model: "home-8-10" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    const modes: unknown[] = [];
    for (const mode of ["hold", "charge", "normal"]) {
      await handle.command?.("battery.control@1", "setMode", { mode });
      modes.push(ctx.latest("battery.control@1").mode);
    }
    expect(fake.state.writes).toEqual([
      { backupSoc: 56, autocharge: false },
      { backupSoc: 95, autocharge: true },
      { backupSoc: 20, autocharge: false },
    ]);
    expect(modes).toEqual(["hold", "charge", "normal"]);
  });

  it("„halten“ unter minSoc hält minSoc + 1 und meldet hold", async () => {
    const { fake, create } = await setup({ model: "home-15" });
    fake.state.soc = 10;
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    await handle.command?.("battery.control@1", "setMode", { mode: "hold" });
    expect(fake.state.writes).toEqual([{ backupSoc: 21, autocharge: false }]);
    expect(ctx.latest("battery.control@1")).toEqual({ mode: "hold" });
  });

  it("folgt einer Änderung in der LG-App spätestens nach 30 s", async () => {
    const { fake, clock, create } = await setup({ model: "home-8-10" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    expect(ctx.latest("battery.control@1")).toEqual({ mode: "normal" });
    Object.assign(fake.state, { backupMode: true, reserve: 60 });
    clock.advance(SETTINGS_INTERVAL_MS);
    await settle(ctx, 2);
    expect(ctx.latest("battery.control@1")).toEqual({ mode: "hold" });
    fake.state.autocharge = true;
    clock.advance(SETTINGS_INTERVAL_MS);
    await settle(ctx, 3);
    expect(ctx.latest("battery.control@1")).toEqual({ mode: "charge" });
  });

  it("weckt nach „halten“ 10 s lang mit 100 %, sichert das Ziel im KV und meldet dabei charge", async () => {
    const { fake, clock, create } = await setup({ model: "home-8-10" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    await handle.command?.("battery.control@1", "setMode", { mode: "hold" });
    await handle.command?.("battery.control@1", "setMode", { mode: "normal" });
    expect(fake.state.writes.at(-1)).toEqual({ backupSoc: 100, autocharge: true });
    expect(ctx.kvData.get(wakeKey("ess"))).toEqual({ backupSoc: 20, autocharge: false });
    expect(ctx.latest("battery.control@1")).toEqual({ mode: "charge" });
    clock.advance(WAKE_UP_MS);
    await until(() => ctx.latest("battery.control@1").mode === "normal");
    expect(fake.state.writes.at(-1)).toEqual({ backupSoc: 20, autocharge: false });
    expect(ctx.kvData.has(wakeKey("ess"))).toBe(false);
  });

  it("schreibt beim Stoppen während des Aufweckens das Ziel, bevor stop endet", async () => {
    const { fake, create } = await setup({ model: "home-8-10" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    await handle.command?.("battery.control@1", "setMode", { mode: "hold" });
    await handle.command?.("battery.control@1", "setMode", { mode: "normal" });
    await handle.stop?.();
    expect(fake.state.writes.at(-1)).toEqual({ backupSoc: 20, autocharge: false });
    expect(ctx.kvData.has(wakeKey("ess"))).toBe(false);
  });

  it("beendet nach einem Neustart ein gesichertes Aufwecken sofort", async () => {
    const { fake, create } = await setup({ model: "home-8-10" });
    Object.assign(fake.state, { backupMode: true, reserve: 100, autocharge: true });
    const saved = { backupSoc: 20, autocharge: false };
    const { ctx, handle } = await create("ess", "ess", PROVIDES.ess, { [wakeKey("ess")]: saved });
    expect(fake.state.writes).toEqual([saved]);
    expect(ctx.kvData.has(wakeKey("ess"))).toBe(false);
    await handle.start?.();
    await settle(ctx);
    expect(ctx.latest("battery.control@1")).toEqual({ mode: "normal" });
  });

  it("scheitert das Schreiben des Ziels, meldet die nächste Abfrage charge", async () => {
    const { fake, clock, create } = await setup({ model: "home-8-10" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    await handle.command?.("battery.control@1", "setMode", { mode: "hold" });
    await handle.command?.("battery.control@1", "setMode", { mode: "normal" });
    fake.state.battAnswer = "fail";
    clock.advance(WAKE_UP_MS);
    await until(() => ctx.lines.some((line) => line.includes("battery wake-up reset failed")));
    const polls = ctx.statuses.length;
    clock.advance(5000);
    await settle(ctx, polls + 1);
    expect(ctx.latest("battery.control@1")).toEqual({ mode: "charge" });
    expect(ctx.kvData.has(wakeKey("ess"))).toBe(true);
  });

  it("meldet ein ESS auf 100 % mit Netzladen ohne gesichertes Ziel als charge", async () => {
    const { fake, create } = await setup({ model: "home-15" });
    Object.assign(fake.state, { backupMode: true, reserve: 100, autocharge: true });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    expect(ctx.latest("battery.control@1")).toEqual({ mode: "charge" });
  });

  it("eine Antwort ohne status gilt als gescheitert", async () => {
    const { fake, create } = await setup({ model: "home-8-10" });
    fake.state.battAnswer = "no-status";
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    await expect(
      handle.command?.("battery.control@1", "setMode", { mode: "hold" }),
    ).rejects.toThrow(/no status/);
  });

  it("entfernt den alten Modus-Schlüssel", async () => {
    const { create } = await setup({ model: "home-8-10" });
    const { ctx } = await create("ess", "ess", PROVIDES.ess, { [legacyModeKey("ess")]: "hold" });
    expect(ctx.kvData.has(legacyModeKey("ess"))).toBe(false);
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
    expect(ctx.latest("battery@1")).toEqual({ soc: 55, power: -1000, phases: 3 });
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

describe("LG ESS: Phasen aus der Systeminfo", () => {
  const infoCalls = (ess: FakeEss) => ess.state.requests.filter((r) => r.endsWith("systeminfo"));

  it.each([
    ["D010KE1N211", 3],
    ["D005KE1N211", undefined],
    [null, undefined],
  ])(
    "Wechselrichter %s: phases %s, auch ohne Steuerung, einmal gelesen",
    async (inverter, phases) => {
      for (const provides of [PROVIDES.ess, ["meter.power@1", "battery@1"]]) {
        const { fake: ess, clock, create } = await setup({ model: "home-8-10", inverter });
        const { ctx, handle } = await create("ess", "ess", provides);
        await handle.start?.();
        await settle(ctx);
        clock.advance(5000);
        await settle(ctx, 2);
        expect((ctx.latest("battery@1") as { phases?: number }).phases).toBe(phases);
        expect(infoCalls(ess)).toHaveLength(1);
        await ess.close();
      }
    },
  );

  it("Systeminfo scheitert ohne Steuerung: eine Warnung, das Gerät läuft ohne Phasen", async () => {
    const { fake: ess, clock, create } = await setup({ model: "home-8-10" });
    ess.state.infoFails = true;
    const { ctx, handle } = await create("ess", "ess", ["meter.power@1", "battery@1"]);
    await handle.start?.();
    await settle(ctx);
    clock.advance(5000);
    await settle(ctx, 2);
    expect(ctx.latest("battery@1")).toEqual({ soc: 55, power: -1000 });
    expect(ctx.lines.filter((line) => line.includes("lg ess system info failed"))).toHaveLength(1);
  });

  it("Systeminfo scheitert mit Steuerung: Fehler der Abfrage, danach erneut", async () => {
    const { fake: ess, clock, create } = await setup({ model: "home-8-10" });
    ess.state.infoFails = true;
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    expect(ctx.published).toEqual([]);
    ess.state.infoFails = false;
    clock.advance(5000);
    await until(() => ctx.published.some((each) => each.capability === "battery@1"));
    expect(ctx.latest("battery@1")).toMatchObject({ phases: 3 });
  });
});

describe("LG ESS: Timeouts", () => {
  const BATT = "/v1/user/setting/batt";
  const WRITE = { backupmode: "on", backup_soc: "50", autocharge: "0" };

  async function sessionFor(timeoutMs: number, sequenceMs?: number) {
    fake = await startFakeEss({ model: "home-8-10" });
    const { host, port, password } = fake;
    const http = new EssHttp({ host, port, insecureTls: true, timeoutMs });
    const { logger } = createTestLogger();
    const session = new EssSession(http, { password, now: () => 0, logger, sequenceMs });
    handles.push({ stop: () => http.close() });
    return { fake, session };
  }

  it("bricht eine tröpfelnde Antwort nach dem Timeout ab, danach geht es weiter", async () => {
    const { fake, session } = await sessionFor(400);
    await session.call("POST", BATT);
    fake.state.trickle = { path: BATT, ms: 100 };
    await expect(session.call("POST", BATT)).rejects.toMatchObject({
      ...{ kind: "network", message: "127.0.0.1 not reachable (timeout)" },
    });
    fake.state.trickle = null;
    await expect(session.call("POST", BATT)).resolves.toMatchObject({ status: "success" });
  });

  it("abgelaufene Sitzung und langsame Anmeldung: kein zweiter Schreibbefehl nach dem Limit", async () => {
    const { fake, session } = await sessionFor(5000, 400);
    await session.call("POST", BATT);
    fake.expireSession();
    fake.state.requests.length = 0;
    fake.state.trickle = { path: LOGIN_PATH, ms: 100 };
    await expect(session.call("PUT", BATT, WRITE)).rejects.toThrow(/timeout/);
    // Auch nach dem Ende der Anmeldung am Gerät folgt nichts mehr
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(fake.state.requests).toEqual([`PUT ${BATT}`, `PUT ${LOGIN_PATH}`]);
    expect(fake.state.writes).toEqual([]);
  });
});

describe("LG ESS: Grenzen minSoc < maxSoc", () => {
  it("nimmt die Standardwerte an einer Stelle und prüft minSoc < maxSoc", () => {
    expect(limitsOf({})).toEqual({ minSoc: 20, maxSoc: 95 });
    expect(limitsOf({ minSoc: 30 })).toEqual({ minSoc: 30, maxSoc: 95 });
    expect(validLimits({ minSoc: 20, maxSoc: 95 })).toBe(true);
    expect(validLimits({ minSoc: 90, maxSoc: 90 })).toBe(false);
    expect(validLimits({ minSoc: 95, maxSoc: 80 })).toBe(false);
  });

  it("der Test scheitert mit minSoc 90 und maxSoc 90 ohne Anfrage an das ESS", async () => {
    const { fake, create } = await setup({ model: "home-8-10" }, { minSoc: 90, maxSoc: 90 });
    const { handle } = await create("ess");
    expect(await handle.test?.()).toEqual({
      ok: false,
      message: { key: "lg-ess.test.limits", params: { minSoc: 90, maxSoc: 90 } },
    });
    expect(fake.state.requests).toEqual([]);
  });

  it("der Netzzähler prüft die Grenzen nicht", async () => {
    const { create } = await setup({ model: "home-8-10" }, { minSoc: 90, maxSoc: 90 });
    const { handle } = await create("grid");
    expect(await handle.test?.()).toMatchObject({ ok: true });
  });

  it("lehnt charge und hold zur Laufzeit ab, ohne zu schreiben; normal wird geschrieben", async () => {
    const { fake, create } = await setup({ model: "home-8-10" }, { minSoc: 90, maxSoc: 90 });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    for (const mode of ["charge", "hold"]) {
      await expect(handle.command?.("battery.control@1", "setMode", { mode })).rejects.toThrow(
        "minSoc 90 % must be below maxSoc 90 %",
      );
    }
    expect(fake.state.writes).toEqual([]);
    expect(ctx.lines.filter((line) => line.includes("battery mode rejected"))).toHaveLength(2);
    await handle.command?.("battery.control@1", "setMode", { mode: "normal" });
    expect(fake.state.writes).toEqual([{ backupSoc: 90, autocharge: false }]);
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

describe("LG ESS: Debug-Log", () => {
  const linesWith = (ctx: Ctx, msg: string) =>
    ctx.lines.filter((line) => line.includes(`msg="${msg}"`));

  it("loggt Anmeldung, Einstellungen und Modell nur beim Wechsel", async () => {
    const { clock, create } = await setup({ model: "home-15" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    for (let poll = 2; poll <= 4; poll++) {
      clock.advance(SETTINGS_INTERVAL_MS);
      await settle(ctx, poll);
    }
    expect(linesWith(ctx, "lg ess login")).toEqual([
      'level=debug msg="lg ess login" ess=127.0.0.1 ok=true',
    ]);
    expect(linesWith(ctx, "lg battery settings")).toEqual([
      'level=debug msg="lg battery settings" backup=false backupSoc=20 autocharge=false mode=normal algSetting=1 winterSetting=off winterStatus=off safetySoc=5',
    ]);
    expect(linesWith(ctx, "lg ess model")).toHaveLength(1);
    expect(linesWith(ctx, "lg ess model")[0]).toMatch(/model=home-15 isGridSelling=/);
  });

  it("loggt Wechselrichter und Kapazität, nie die Seriennummer", async () => {
    const { create } = await setup({ model: "home-8-10" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    await handle.test?.();
    expect(linesWith(ctx, "lg ess firmware")).toEqual([
      'level=info msg="lg ess firmware" version=10.10.7480 controllable=true inverter=D008KE1N211 batteryCapacity=142 phases=3',
    ]);
    expect(ctx.lines.join("\n")).not.toContain(FAKE_SERIAL);
  });

  it("loggt die Richtungsfelder bei jedem Wechsel des Netzladens", async () => {
    const { fake, clock, create } = await setup({ model: "home-8-10" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    for (const [index, autocharge] of [true, true, false].entries()) {
      fake.state.autocharge = autocharge;
      clock.advance(5000);
      await settle(ctx, index + 2);
    }
    const values = linesWith(ctx, "lg grid charging").map(
      (l) => /isChargingFromGrid=(\d)/.exec(l)?.[1],
    );
    expect(values).toEqual(["0", "1", "0"]);
    expect(linesWith(ctx, "lg grid charging")[1]).toContain("isBatteryCharging=1");
  });

  it("loggt eine abgelaufene Sitzung mit Pfad", async () => {
    const { fake, clock, create } = await setup({ model: "home-8-10" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    fake.expireSession();
    clock.advance(5000);
    await settle(ctx, 2);
    expect(linesWith(ctx, "lg ess session expired")).toEqual([
      'level=debug msg="lg ess session expired" ess=127.0.0.1 path=/v1/user/essinfo/home',
    ]);
    expect(linesWith(ctx, "lg ess login")).toHaveLength(2);
  });

  it("loggt eine gescheiterte Anmeldung mit Zahl und Wartezeit", async () => {
    const { create } = await setup({ model: "home-8-10" }, { password: "falsch" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    expect(linesWith(ctx, "lg ess login failed")).toEqual([
      'level=debug msg="lg ess login failed" ess=127.0.0.1 failures=1 retryMs=2000',
    ]);
  });

  it("loggt den Weg in set (schreiben, aufwecken, während des Aufweckens nichts) und das Schreiben", async () => {
    const { clock, create } = await setup({ model: "home-8-10" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    await handle.command?.("battery.control@1", "setMode", { mode: "hold" });
    await handle.command?.("battery.control@1", "setMode", { mode: "normal" });
    await handle.command?.("battery.control@1", "setMode", { mode: "normal" });
    clock.advance(WAKE_UP_MS);
    await until(() => linesWith(ctx, "lg battery wake-up finished").length === 1);
    expect(linesWith(ctx, "lg battery mode")).toEqual([
      'level=debug msg="lg battery mode" mode=hold path=write backupSoc=56 autocharge=false',
      'level=debug msg="lg battery mode" mode=normal path=wake-up backupSoc=20 autocharge=false',
      'level=debug msg="lg battery mode" mode=normal path=skip-during-wake-up backupSoc=20 autocharge=false',
    ]);
    expect(linesWith(ctx, "lg battery write")).toEqual([
      'level=debug msg="lg battery write" ess=127.0.0.1 backupSoc=56 autocharge=false status=success',
      'level=debug msg="lg battery write" ess=127.0.0.1 backupSoc=100 autocharge=true status=success',
      'level=debug msg="lg battery write" ess=127.0.0.1 backupSoc=20 autocharge=false status=success',
    ]);
    expect(linesWith(ctx, "lg battery wake-up started")).toHaveLength(1);
    expect(linesWith(ctx, "lg battery wake-up finished")).toEqual([
      'level=debug msg="lg battery wake-up finished" backupSoc=20 autocharge=false',
    ]);
  });

  it("schreibt weder Passwort noch auth_key ins Log", async () => {
    const { fake, clock, create } = await setup({ model: "home-8-10" });
    const { ctx, handle } = await create("ess");
    await handle.start?.();
    await settle(ctx);
    fake.expireSession();
    clock.advance(5000);
    await settle(ctx, 2);
    await handle.command?.("battery.control@1", "setMode", { mode: "charge" });
    const log = ctx.lines.join("\n");
    expect(fake.authKeys).toHaveLength(2);
    for (const secret of [fake.password, ...fake.authKeys]) expect(log).not.toContain(secret);
  });
});
