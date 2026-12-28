import { createTestDeviceContext, flushPromises, type FakeClock } from "@voltgate/sdk/testing";
import type { MdnsService } from "@voltgate/sdk/worker";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GoeClient, GoeError } from "../src/client.js";
import { checkedCurrent, commandValues, goeCharger, testConnection } from "../src/devices.js";
import { identify } from "../src/discover.js";
import { chargerStatus, isEnabled, parseStatus, phasesOf } from "../src/readings.js";
import { startFakeGoe, type FakeGoe, type FakeGoeOptions } from "./fake-goe.js";

let fake: FakeGoe | undefined;

/** Grenzen einer 16-A-Wallbox */
const LIMITS = { mca: 6, ama: 16 };

afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

async function deviceFor(options: FakeGoeOptions = {}, kv: Record<string, unknown> = {}) {
  fake = await startFakeGoe(options);
  return deviceAt(fake, kv);
}

/** Gerät an einem laufenden Fake; `kv` füllt den Speicher vor `create` (wie nach einem Neustart) */
async function deviceAt(goe: FakeGoe, kv: Record<string, unknown> = {}) {
  const provides = ["charger@1", "charger.phases@1", "meter.power@1"];
  const ctx = createTestDeviceContext({ type: "goe-charger", provides });
  for (const [key, value] of Object.entries(kv)) ctx.kvData.set(key, value);
  const handle = await goeCharger.create(ctx, { host: goe.host, port: goe.port });
  return { ctx, handle, fake: goe };
}

/** Nächste Abfrage nach `ms` (Standard: Takt 2 s) und warten, bis sie fertig ist */
async function nextPoll(ctx: ReturnType<typeof createTestDeviceContext>, ms = 2000) {
  const count = ctx.statuses.length + 1;
  (ctx.clock as FakeClock).advance(ms);
  await settle(ctx, count);
}

function setRequests(goe: FakeGoe): string[] {
  return goe.state.requests.filter((r) => r.startsWith("/api/set"));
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
    const values = (capability: string, name: string, args: Record<string, unknown>) =>
      commandValues(capability, name, args, LIMITS);
    expect(values("charger@1", "enable", { enabled: true })).toEqual({ frc: 2 });
    expect(values("charger@1", "enable", { enabled: false })).toEqual({ frc: 1 });
    expect(values("charger@1", "setCurrent", { current: 10 })).toEqual({ amp: 10 });
    expect(values("charger.phases@1", "setPhases", { phases: 1 })).toEqual({ psm: 1 });
    expect(values("charger.phases@1", "setPhases", { phases: 3 })).toEqual({ psm: 2 });
    expect(() => values("charger.phases@1", "setPhases", { phases: 2 })).toThrow();
  });

  it("nimmt nur ganze Ampere zwischen mca und ama an, ohne zu runden", () => {
    expect(checkedCurrent(6, LIMITS)).toBe(6);
    expect(checkedCurrent(16, LIMITS)).toBe(16);
    for (const current of [5, 17, 9.6, "10", null]) {
      expect(() => checkedCurrent(current, LIMITS)).toThrow(GoeError);
    }
    expect(() => checkedCurrent(10, {})).toThrow(/outside \?–\? A/);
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
    await handle.command?.("charger.phases@1", "setPhases", { phases: 1 });
    await handle.command?.("charger@1", "enable", { enabled: true });
    await handle.command?.("charger@1", "setCurrent", { current: 12 });
    expect(fake.state.requests.filter((r) => r.startsWith("/api/set"))).toEqual([
      "/api/set?psm=1",
      "/api/set?frc=2",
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
      "current 40 A outside 6–16 A",
    );
    const client = new GoeClient({ host: fake.host, port: fake.port });
    await expect(client.set({ fna: "x" })).rejects.toBeInstanceOf(GoeError);
  });

  it("lehnt einen Strom außerhalb der Grenzen ab, ohne /api/set aufzurufen", async () => {
    const { ctx, handle, fake } = await deviceFor();
    await handle.start?.();
    await settle(ctx);
    for (const current of [5, 17, 9.5]) {
      await expect(handle.command?.("charger@1", "setCurrent", { current })).rejects.toBeInstanceOf(
        GoeError,
      );
    }
    expect(fake.state.requests.some((r) => r.startsWith("/api/set"))).toBe(false);
    await handle.command?.("charger@1", "setCurrent", { current: 7 });
    expect(fake.state.requests.filter((r) => r.startsWith("/api/set"))).toEqual(["/api/set?amp=7"]);
    await handle.stop?.();
  });

  it("meldet die Seriennummer als Kennung im Test und zur Laufzeit", async () => {
    const { ctx, handle, fake } = await deviceFor();
    await handle.start?.();
    await settle(ctx);
    expect(ctx.identities).toEqual(["123456"]);
    const client = new GoeClient({ host: fake.host, port: fake.port });
    expect(await testConnection(client)).toMatchObject({ ok: true, identity: "123456" });
    await handle.stop?.();
  });

  it("meldet während der Pause nach einem Phasenwechsel unter Last complete, danach charging", async () => {
    const { ctx, handle, fake } = await deviceFor();
    await handle.start?.();
    await settle(ctx);
    fake.plugIn();
    await handle.command?.("charger@1", "enable", { enabled: true });
    expect(ctx.latest("charger@1")).toMatchObject({ status: "charging" });
    await handle.command?.("charger.phases@1", "setPhases", { phases: 1 });
    expect(ctx.latest("charger@1")).toMatchObject({ status: "complete" });
    expect(ctx.latest("meter.power@1").power).toBe(0);
    await handle.command?.("charger@1", "setCurrent", { current: 10 });
    expect(ctx.latest("charger@1")).toMatchObject({ status: "complete" });
    await handle.command?.("charger@1", "setCurrent", { current: 10 });
    expect(ctx.latest("charger@1")).toMatchObject({ status: "charging", current: 10 });
    expect(ctx.latest("charger.phases@1")).toEqual({ phases: 1 });
    await handle.stop?.();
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

/** TXT des go-e V4 (Firmware 59.4) aus dem Heimnetz, gemessen am 2026-12-19 */
const V4_SERVICE: MdnsService = {
  name: "go-eCharger_254657",
  type: "_go-e_go-echarger._tcp",
  host: "go-echarger_254657.local",
  addresses: ["192.168.178.50"],
  port: 80,
  txt: {
    ...{ proto: "3", protocol: "2", version: "59.4", devicetype: "go-eCharger_V4" },
    ...{ devicefamily: "goecharger", manufacturer: "go-e" },
    ...{ friendly_name: "go-eCharger_254657", serial: "254657" },
  },
};

function withoutKey(txt: Record<string, string>, key: string): Record<string, string> {
  return Object.fromEntries(Object.entries(txt).filter(([each]) => each !== key));
}

describe("go-e: Discovery aus TXT", () => {
  it("erkennt den go-e V4 mit Name, Host, Port und Details", () => {
    expect(identify(V4_SERVICE)).toEqual({
      type: "goe-charger",
      name: "go-eCharger_254657",
      host: "192.168.178.50",
      config: { host: "192.168.178.50", port: 80 },
      details: { model: "go-eCharger_V4", serial: "254657", fw: "59.4" },
    });
  });

  it("nimmt ohne friendly_name die Seriennummer in den Namen, sonst fna", () => {
    const txt = withoutKey(V4_SERVICE.txt, "friendly_name");
    expect(identify({ ...V4_SERVICE, txt })?.name).toBe("go-eCharger 254657");
    expect(identify({ ...V4_SERVICE, txt: { ...txt, fna: "Garage" } })?.name).toBe("Garage");
    expect(identify({ ...V4_SERVICE, txt: { serial: "1" } })?.details).toEqual({ serial: "1" });
  });

  it("liefert null ohne Seriennummer oder ohne Adresse", () => {
    const txt = withoutKey(V4_SERVICE.txt, "serial");
    expect(identify({ ...V4_SERVICE, txt })).toBeNull();
    expect(identify({ ...V4_SERVICE, txt: { ...txt, serial: " " } })).toBeNull();
    expect(identify({ ...V4_SERVICE, addresses: [] })).toBeNull();
  });

  it("nimmt die IPv4 auch hinter einer IPv6 und den Port des Dienstes", () => {
    const service = { ...V4_SERVICE, addresses: ["fe80::1", "192.168.178.51"], port: 8080 };
    expect(identify(service)).toMatchObject({
      host: "192.168.178.51",
      config: { host: "192.168.178.51", port: 8080 },
    });
    expect(identify({ ...V4_SERVICE, addresses: ["fe80::1"] })?.host).toBe("fe80::1");
    expect(identify({ ...V4_SERVICE, port: 0 })?.config).toMatchObject({ port: 80 });
  });

  it("kürzt überlange Werte", () => {
    const long = "x".repeat(300);
    const txt = { ...V4_SERVICE.txt, friendly_name: long, devicetype: long, version: long };
    const device = identify({ ...V4_SERVICE, txt });
    expect(device?.name).toHaveLength(80);
    expect(device?.details?.model).toHaveLength(200);
    expect(device?.details?.fw).toHaveLength(200);
  });
});

describe("go-e: frc nach Abstecken wiederherstellen", () => {
  it("stellt die Pause nach dem Abstecken wieder her, ohne enabled: true zu melden", async () => {
    const { ctx, handle, fake } = await deviceFor();
    await handle.start?.();
    await settle(ctx);
    fake.plugIn();
    await handle.command?.("charger@1", "enable", { enabled: false });
    const from = ctx.published.length;
    fake.unplug();
    await nextPoll(ctx);
    expect(fake.state.frc).toBe(1);
    expect(setRequests(fake)).toEqual(["/api/set?frc=1", "/api/set?frc=1"]);
    const reported = ctx.published.slice(from).filter((e) => e.capability === "charger@1");
    expect(reported.length).toBeGreaterThan(0);
    expect(reported.every((entry) => entry.values.enabled === false)).toBe(true);
    expect(ctx.lines.filter((line) => line.includes("go-e force state restored"))).toHaveLength(1);
    expect(ctx.kvData.get("frc.test-device")).toEqual({ serial: "123456", frc: 1, rbc: 1 });
    await handle.stop?.();
  });

  it("merkt sich frc=2 aus der go-e-App und stellt es nach dem Abstecken wieder her", async () => {
    const { ctx, handle, fake } = await deviceFor();
    await handle.start?.();
    await settle(ctx);
    fake.plugIn();
    fake.state.frc = 2;
    await nextPoll(ctx);
    fake.unplug();
    await nextPoll(ctx);
    expect(fake.state.frc).toBe(2);
    expect(setRequests(fake)).toEqual(["/api/set?frc=2"]);
    expect(ctx.latest("charger@1")).toMatchObject({ enabled: true });
    await handle.stop?.();
  });

  it("stellt nach einem Neustart des Addons aus dem KV wieder her", async () => {
    const goe = (fake = await startFakeGoe());
    const stored = { serial: "123456", frc: 1, rbc: 1 };
    const { ctx, handle } = await deviceAt(goe, { "frc.test-device": stored });
    await handle.start?.();
    await settle(ctx);
    expect(goe.state.frc).toBe(1);
    expect(ctx.latest("charger@1")).toMatchObject({ enabled: false });
    await handle.stop?.();
  });

  it("schreibt mit einem KV-Eintrag im alten Format (Host statt Seriennummer) nichts", async () => {
    const goe = (fake = await startFakeGoe());
    const { ctx, handle } = await deviceAt(goe, { "frc.test-device": { host: goe.host, frc: 1 } });
    await handle.start?.();
    await settle(ctx);
    expect(goe.state.frc).toBe(0);
    expect(setRequests(goe)).toEqual([]);
    await handle.stop?.();
  });

  it("schreibt dasselbe frc nur einmal ins KV", async () => {
    const { ctx, handle } = await deviceFor();
    const set = vi.spyOn(ctx.addon.kv, "set");
    await handle.start?.();
    await settle(ctx);
    await handle.command?.("charger@1", "enable", { enabled: true });
    for (let i = 0; i < 5; i++) await nextPoll(ctx);
    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith("frc.test-device", { serial: "123456", frc: 2, rbc: 1 });
    await handle.stop?.();
  });

  it("lässt frc=0 ohne gemerkten Wert und meldet die Freigabe nach alw", async () => {
    const { ctx, handle, fake } = await deviceFor();
    await handle.start?.();
    await settle(ctx);
    fake.plugIn();
    await nextPoll(ctx);
    expect(fake.state.frc).toBe(0);
    expect(setRequests(fake)).toEqual([]);
    expect(ctx.latest("charger@1")).toMatchObject({ enabled: true, status: "charging" });
    expect(ctx.kvData.size).toBe(0);
    await handle.stop?.();
  });

  it("meldet error, wenn das Zurückschreiben scheitert, und versucht es bei der nächsten Abfrage", async () => {
    const { ctx, handle, fake } = await deviceFor();
    await handle.start?.();
    await settle(ctx);
    await handle.command?.("charger@1", "enable", { enabled: false });
    fake.unplug();
    fake.state.readOnly = true;
    await nextPoll(ctx);
    expect(ctx.statuses.at(-1)).toMatchObject({ state: "error" });
    fake.state.readOnly = false;
    await nextPoll(ctx);
    expect(ctx.statuses.at(-1)).toEqual({ state: "ok", message: undefined });
    expect(fake.state.frc).toBe(1);
    await handle.stop?.();
  });
});

const restoredLines = (ctx: ReturnType<typeof createTestDeviceContext>) =>
  ctx.lines.filter((line) => line.includes("go-e force state restored"));

/** Angestecktes Auto, von voltgate pausiert (`frc` = 1); `writes` zählt ab hier */
async function pausedWithCar(options: FakeGoeOptions = {}, rbc: number | null = 1) {
  const device = await deviceFor(options);
  device.fake.state.rbc = rbc;
  await device.handle.start?.();
  await settle(device.ctx);
  device.fake.plugIn();
  await device.handle.command?.("charger@1", "enable", { enabled: false });
  device.fake.state.requests.length = 0;
  return { ...device, writes: () => setRequests(device.fake) };
}

describe("go-e: Vorgabe nur für dieselbe Wallbox", () => {
  it("schreibt nie an eine andere Seriennummer und meldet deren Kennung", async () => {
    const { ctx, handle, fake, writes } = await pausedWithCar();
    Object.assign(fake.state, { sse: "999999", frc: 0 });
    await nextPoll(ctx);
    expect(writes()).toEqual([]);
    expect(ctx.identities.at(-1)).toBe("999999");
    fake.state.frc = 2;
    await nextPoll(ctx);
    Object.assign(fake.state, { sse: "123456", frc: 0 });
    await nextPoll(ctx);
    expect(writes()).toEqual([]);
    expect(fake.state.frc).toBe(0);
    await handle.stop?.();
  });

  it("meldet die Kennung, bevor es schreibt", async () => {
    const { ctx, handle, fake } = await pausedWithCar();
    const order: string[] = [];
    vi.spyOn(ctx, "identity").mockImplementation(() => {
      order.push(`identity, Schreibbefehle: ${setRequests(fake).length}`);
    });
    fake.unplug();
    await nextPoll(ctx);
    expect(order).toEqual(["identity, Schreibbefehle: 0"]);
    expect(setRequests(fake)).toEqual(["/api/set?frc=1"]);
    await handle.stop?.();
  });
});

describe("go-e: Neutral mit angestecktem Auto", () => {
  it("stellt nach einem Neustart der Wallbox immer wieder her, auch zweimal binnen 10 min", async () => {
    const { ctx, handle, fake, writes } = await pausedWithCar();
    for (let i = 0; i < 2; i++) {
      fake.reboot();
      await nextPoll(ctx, 60_000);
      expect(fake.state.frc).toBe(1);
    }
    expect(writes()).toHaveLength(2);
    expect(restoredLines(ctx)).toEqual([
      'level=info msg="go-e force state restored" frc=1 cause=reboot',
    ]);
    await handle.stop?.();
  });

  it("stellt das erste Neutral wieder her und nimmt ein zweites nach 5 min an", async () => {
    const { ctx, handle, fake, writes } = await pausedWithCar();
    fake.state.frc = 0;
    await nextPoll(ctx);
    expect(fake.state.frc).toBe(1);
    fake.state.frc = 0;
    await nextPoll(ctx, 5 * 60_000);
    await nextPoll(ctx);
    expect(fake.state.frc).toBe(0);
    expect(writes()).toHaveLength(1);
    expect(ctx.latest("charger@1")).toMatchObject({ enabled: true, status: "charging" });
    expect(ctx.kvData.has("frc.test-device")).toBe(false);
    expect(ctx.lines).toContain('level=info msg="go-e force state restored" frc=1 cause=neutral');
    expect(ctx.lines.filter((line) => line.includes("go-e neutral accepted"))).toHaveLength(1);
    await handle.stop?.();
  });

  it("stellt ein zweites Neutral nach 11 min wieder her", async () => {
    const { ctx, handle, fake, writes } = await pausedWithCar();
    fake.state.frc = 0;
    await nextPoll(ctx);
    fake.state.frc = 0;
    await nextPoll(ctx, 11 * 60_000);
    expect(fake.state.frc).toBe(1);
    expect(writes()).toHaveLength(2);
    await handle.stop?.();
  });

  it("zählt eine gescheiterte Wiederherstellung nicht als erstes Neutral", async () => {
    const { ctx, handle, fake } = await pausedWithCar();
    Object.assign(fake.state, { frc: 0, readOnly: true });
    await nextPoll(ctx);
    expect(ctx.statuses.at(-1)).toMatchObject({ state: "error" });
    fake.state.readOnly = false;
    await nextPoll(ctx);
    expect(ctx.statuses.at(-1)).toMatchObject({ state: "ok" });
    expect(fake.state.frc).toBe(1);
    expect(ctx.lines.some((line) => line.includes("go-e neutral accepted"))).toBe(false);
    await handle.stop?.();
  });

  it("beginnt nach einem Befehl des Core von vorn", async () => {
    const { ctx, handle, fake } = await pausedWithCar();
    fake.state.frc = 0;
    await nextPoll(ctx);
    await handle.command?.("charger@1", "enable", { enabled: false });
    fake.state.frc = 0;
    await nextPoll(ctx);
    expect(fake.state.frc).toBe(1);
    await handle.stop?.();
  });

  it("stellt ohne den Zähler rbc immer wieder her", async () => {
    const { ctx, handle, fake } = await pausedWithCar({}, null);
    for (let i = 0; i < 3; i++) {
      fake.state.frc = 0;
      await nextPoll(ctx);
      expect(fake.state.frc).toBe(1);
    }
    expect(restoredLines(ctx)).toEqual([
      'level=info msg="go-e force state restored" frc=1 cause=noCounter',
    ]);
    await handle.stop?.();
  });

  it("loggt tägliches Abstecken nur einmal", async () => {
    const { ctx, handle, fake } = await pausedWithCar();
    for (let day = 0; day < 4; day++) {
      fake.unplug();
      await nextPoll(ctx);
      expect(fake.state.frc).toBe(1);
      fake.plugIn();
      await nextPoll(ctx, 24 * 3_600_000);
    }
    expect(restoredLines(ctx)).toEqual([
      'level=info msg="go-e force state restored" frc=1 cause=unplugged',
    ]);
    await handle.stop?.();
  });
});

describe("go-e: Debug-Log", () => {
  const linesWith = (ctx: ReturnType<typeof createTestDeviceContext>, msg: string) =>
    ctx.lines.filter((line) => line.includes(`msg="${msg}"`));

  it("loggt den Status nur bei einer Änderung, ohne Messwerte", async () => {
    const { ctx, handle, fake } = await deviceFor();
    await handle.start?.();
    await settle(ctx);
    for (let poll = 0; poll < 3; poll++) await nextPoll(ctx);
    expect(linesWith(ctx, "goe status")).toHaveLength(1);
    expect(linesWith(ctx, "goe status")[0]).toMatch(/^level=debug msg="goe status" alw=\S+ car=1 /);
    expect(linesWith(ctx, "goe status")[0]).not.toMatch(/nrg=|eto=|wh=/);
    fake.plugIn();
    await nextPoll(ctx);
    await nextPoll(ctx);
    expect(linesWith(ctx, "goe status")).toHaveLength(2);
    await handle.stop?.();
  });

  it("loggt gesendete Werte, beim Strom mit den Grenzen", async () => {
    const { ctx, handle, fake } = await deviceFor();
    await handle.start?.();
    await settle(ctx);
    fake.plugIn();
    await handle.command?.("charger@1", "setCurrent", { current: 12 });
    await handle.command?.("charger.phases@1", "setPhases", { phases: 1 });
    expect(linesWith(ctx, "goe set")).toEqual([
      'level=debug msg="goe set" amp=12 mca=6 ama=16',
      'level=debug msg="goe set" psm=1',
    ]);
    await handle.stop?.();
  });

  it("loggt ein neu gemerktes frc mit Quelle", async () => {
    const { ctx, handle, fake } = await deviceFor();
    await handle.start?.();
    await settle(ctx);
    fake.plugIn();
    await handle.command?.("charger@1", "enable", { enabled: false });
    fake.state.frc = 2;
    await nextPoll(ctx);
    await nextPoll(ctx);
    expect(linesWith(ctx, "goe force remembered")).toEqual([
      'level=debug msg="goe force remembered" frc=1 source=command',
      'level=debug msg="goe force remembered" frc=2 source=poll',
    ]);
    await handle.stop?.();
  });
});
