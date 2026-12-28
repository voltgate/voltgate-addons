import { createTestDeviceContext, FakeClock, flushPromises, waitFor } from "@voltgate/sdk/testing";
import { afterEach, describe, expect, it } from "vitest";
import { TapoClient } from "../src/client.js";
import { EMAIL_KEY, protocolKey, tapoPlug } from "../src/devices.js";
import { TapoTransportError } from "../src/errors.js";
import { LoginGuard } from "../src/login-guard.js";
import { startFakeTapo, type FakeTapo, type FakeTapoOptions } from "./fake-tapo.js";

let fake: FakeTapo | undefined;

afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

type Ctx = ReturnType<typeof createTestDeviceContext>;

const BOTH = ["switch@1", "meter.power@1"];

async function plugFor(
  options: FakeTapoOptions,
  ctx: Ctx = createTestDeviceContext({ id: "keller", provides: BOTH }),
) {
  fake = await startFakeTapo(options);
  const config = {
    host: fake.host,
    port: fake.port,
    email: "user@example.com",
    password: "geheim",
  };
  const handle = await tapoPlug.create(ctx, config);
  return { ctx, handle, fake, config };
}

/** Wartet, bis `count` Zustände gemeldet sind (echte HTTP-Anfragen an den Fake) */
async function settle(ctx: Ctx, count = 1) {
  for (let i = 0; i < 500 && ctx.statuses.length < count; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    await flushPromises();
  }
}

describe("Tapo über KLAP", () => {
  it("liest Zustand und Leistung, schaltet und merkt sich KLAP im KV", async () => {
    const { ctx, handle, fake } = await plugFor({ protocol: "KLAP", power: 12_500 });
    await handle.start?.();
    await settle(ctx);
    expect(ctx.statuses.at(-1)?.state).toBe("ok");
    expect(ctx.latest("switch@1")).toEqual({ on: false });
    await handle.command?.("switch@1", "set", { on: true });
    expect(fake.state.on).toBe(true);
    expect(ctx.latest("switch@1")).toEqual({ on: true });
    expect(ctx.latest("meter.power@1")).toEqual({ power: 12.5 });
    expect(ctx.kvData.get(protocolKey("keller"))).toBe("KLAP");
    expect(fake.state.calls).not.toContain("tpap.discover");
    await handle.stop?.();
  });

  it("testet die Verbindung mit Modell, Protokoll und Firmware", async () => {
    const { handle } = await plugFor({ protocol: "KLAP" });
    expect(await handle.test?.()).toMatchObject({
      ok: true,
      message: {
        key: "tapo.test.ok",
        params: { model: "P110", protocol: "KLAP", firmware: "1.4.8" },
      },
      details: { name: "Steckdose Keller" },
      provides: BOTH,
      model: "Tapo P110",
      identity: "aabbccddeeff",
    });
  });

  it("erkennt eine P100 ohne Messung und fragt dann keine Leistung ab", async () => {
    const ctx = createTestDeviceContext({ id: "keller", provides: ["switch@1"] });
    const { handle, fake } = await plugFor({ protocol: "KLAP", model: "P100" }, ctx);
    expect(await handle.test?.()).toMatchObject({
      ok: true,
      provides: ["switch@1"],
      model: "Tapo P100",
    });
    fake.state.calls.length = 0;
    await handle.start?.();
    await settle(ctx);
    expect(ctx.latest("switch@1")).toEqual({ on: false });
    expect(ctx.latest("meter.power@1")).toEqual({});
    expect(fake.state.calls).not.toContain("get_energy_usage");
    await handle.stop?.();
  });

  it("ruft get_current_power nicht auf, solange get_energy_usage current_power liefert", async () => {
    const { ctx, handle, fake } = await plugFor({ protocol: "KLAP", power: 12_500 });
    await handle.start?.();
    await settle(ctx);
    await handle.command?.("switch@1", "set", { on: true });
    expect(ctx.latest("meter.power@1")).toEqual({ power: 12.5 });
    expect(fake.state.calls).not.toContain("get_current_power");
    await handle.stop?.();
  });

  it("nimmt ohne current_power in get_energy_usage die Leistung aus get_current_power (W)", async () => {
    const { ctx, handle, fake } = await plugFor({ protocol: "KLAP", power: 40_000 });
    fake.state.energyPower = false;
    await handle.start?.();
    await settle(ctx);
    await handle.command?.("switch@1", "set", { on: true });
    expect(ctx.latest("meter.power@1")).toEqual({ power: 40 });
    expect(fake.state.calls).toContain("get_current_power");
    expect(await handle.test?.()).toMatchObject({ ok: true, provides: BOTH });
    await handle.stop?.();
  });

  it("meldet error statt 0 W, wenn keine der beiden Methoden current_power liefert", async () => {
    const { ctx, handle, fake } = await plugFor({ protocol: "KLAP", power: 40_000 });
    Object.assign(fake.state, { energyPower: false, currentPower: false });
    await handle.start?.();
    await settle(ctx);
    expect(ctx.statuses.at(-1)).toMatchObject({
      state: "error",
      message: expect.stringContaining("no current_power in get_energy_usage or get_current_power"),
    });
    expect(ctx.published.some((entry) => entry.capability === "meter.power@1")).toBe(false);
    await handle.stop?.();
  });

  it("meldet ein falsches Passwort", async () => {
    fake = await startFakeTapo({ protocol: "KLAP", password: "anders" });
    const ctx = createTestDeviceContext();
    const config = {
      host: fake.host,
      port: fake.port,
      email: "user@example.com",
      password: "geheim",
    };
    const handle = await tapoPlug.create(ctx, config);
    expect(await handle.test?.()).toMatchObject({ ok: false, message: { key: "tapo.test.auth" } });
  });
});

describe("Tapo über TPAP", () => {
  it("wechselt bei 403 auf TPAP, schaltet und merkt sich TPAP im KV", async () => {
    const { ctx, handle, fake } = await plugFor({ protocol: "TPAP", power: 2_000_000 });
    await handle.start?.();
    await settle(ctx);
    expect(ctx.statuses.at(-1)).toEqual({ state: "ok", message: undefined });
    expect(fake.state.calls.slice(0, 4)).toEqual([
      "klap.handshake1",
      "tpap.discover",
      "tpap.pake_register",
      "tpap.pake_share",
    ]);
    await handle.command?.("switch@1", "set", { on: true });
    expect(ctx.latest("switch@1")).toEqual({ on: true });
    expect(ctx.latest("meter.power@1")).toEqual({ power: 2000 });
    expect(ctx.kvData.get(protocolKey("keller"))).toBe("TPAP");
    expect(await handle.test?.()).toMatchObject({ message: { params: { protocol: "TPAP" } } });
    await handle.stop?.();
  });

  it("versucht das gespeicherte TPAP zuerst und meldet sich nach Sitzungsverlust neu an", async () => {
    const ctx = createTestDeviceContext({ id: "keller" });
    ctx.kvData.set(protocolKey("keller"), "TPAP");
    const { handle, fake } = await plugFor({ protocol: "TPAP" }, ctx);
    await handle.start?.();
    await settle(ctx);
    expect(fake.state.calls).not.toContain("klap.handshake1");
    fake.state.dropSessions();
    await handle.command?.("switch@1", "set", { on: true });
    expect(fake.state.on).toBe(true);
    expect(fake.state.calls.filter((call) => call === "tpap.pake_share")).toHaveLength(2);
    await handle.stop?.();
  });

  it("meldet ein falsches Passwort als Anmeldefehler", async () => {
    fake = await startFakeTapo({ protocol: "TPAP", password: "anders" });
    const client = new TapoClient({
      ...{ address: fake.address, email: "x", password: "geheim" },
      now: () => 0,
    });
    await expect(client.getState()).rejects.toMatchObject({ kind: "auth" });
  });

  it("meldet ein nicht erreichbares Gerät", async () => {
    fake = await startFakeTapo({ protocol: "KLAP" });
    const address = fake.address;
    await fake.close();
    fake = undefined;
    const client = new TapoClient({ address, email: "x", password: "y", now: () => 0 });
    await expect(client.getState()).rejects.toMatchObject({ kind: "network" });
  });
});

describe("Wartezeit nach abgelehnten Anmeldungen", () => {
  const PASSWORD = "geheim-falsch-4711";

  /** Steckdose mit anderem Passwort, die alle 5 s abgefragt wird */
  async function rejected(protocol: "KLAP" | "TPAP" = "KLAP", locked = false) {
    fake = await startFakeTapo({ protocol, password: "anders" });
    fake.state.locked = locked;
    const clock = new FakeClock();
    const ctx = createTestDeviceContext({ id: "keller", provides: BOTH, clock });
    const { host, port, state } = fake;
    const config = { host, port, email: "user@example.com", password: PASSWORD, pollInterval: 5 };
    const handle = await tapoPlug.create(ctx, config);
    const start = clock.now();
    /** Abfragen im Takt bis `untilS` nach dem Start; liefert die Zeiten der Anmeldungen [s] */
    const loginsUntil = async (untilS: number) => {
      const times: number[] = [];
      let logins = state.logins;
      const note = () => {
        if (state.logins > logins) times.push((clock.now() - start) / 1000);
        logins = state.logins;
      };
      for (; (clock.now() - start) / 1000 < untilS; note()) {
        const polls = ctx.statuses.length;
        clock.advance(5000);
        await settle(ctx, polls + 1);
      }
      return times;
    };
    await handle.start?.();
    await settle(ctx);
    return { ctx, handle, state, loginsUntil };
  }

  it("falsches Passwort, Abfrage alle 5 s: Anmeldungen nach 0, 30, 90, 210 und 450 s", async () => {
    const { ctx, handle, state, loginsUntil } = await rejected();
    expect(state.logins).toBe(1);
    expect(await loginsUntil(600)).toEqual([30, 90, 210, 450]);
    expect(ctx.statuses.at(-1)).toMatchObject({
      state: "error",
      message: expect.stringContaining("login rejected"),
    });
    const paused = ctx.lines.filter((line) => line.includes("tapo login paused"));
    expect(paused).toHaveLength(5);
    expect(paused[0]).toBe('level=warn msg="tapo login paused" retryMs=30000 locked=false');
    expect(ctx.lines.join("\n")).not.toContain(PASSWORD);
    await handle.stop?.();
  });

  it("gemeldete Sperre: nächster Versuch nach 15 min", async () => {
    const { handle, loginsUntil } = await rejected("TPAP", true);
    expect(await loginsUntil(1000)).toEqual([900]);
    await handle.stop?.();
  });

  it("ein Schaltbefehl scheitert sofort, „Verbindung testen“ meldet sich an", async () => {
    const { handle, state, loginsUntil } = await rejected();
    await expect(handle.command?.("switch@1", "set", { on: true })).rejects.toThrow(
      /login rejected/,
    );
    expect(state.logins).toBe(1);
    expect(await handle.test?.()).toMatchObject({ ok: false, message: { key: "tapo.test.auth" } });
    expect(state.logins).toBe(2);
    // Der Fehlschlag des Tests verlängert die Wartezeit auf 60 s
    expect(await loginsUntil(100)).toEqual([60]);
    await handle.stop?.();
  });
});

describe("LoginGuard", () => {
  const auth = (locked = false) => new TapoTransportError("auth", "abgelehnt", { locked });

  it("verdoppelt bis 15 min, Erfolg setzt zurück", () => {
    const guard = new LoginGuard();
    const waits = [1, 2, 3, 4, 5, 6, 7].map(() => {
      guard.failed(auth(), 0);
      const seconds = [30, 60, 120, 240, 480, 900].find((s) => !blocked(guard, s * 1000));
      return seconds;
    });
    expect(waits).toEqual([30, 60, 120, 240, 480, 900, 900]);
    guard.succeeded();
    expect(blocked(guard, 0)).toBe(false);
    guard.failed(auth(), 0);
    expect(blocked(guard, 29_999)).toBe(true);
    expect(blocked(guard, 30_000)).toBe(false);
  });

  it("Netzfehler ergeben keine Wartezeit", () => {
    const guard = new LoginGuard();
    guard.failed(new TapoTransportError("network", "timeout"), 0);
    expect(blocked(guard, 0)).toBe(false);
  });

  function blocked(guard: LoginGuard, now: number): boolean {
    try {
      guard.check(now);
      return false;
    } catch {
      return true;
    }
  }
});

describe("Timeout der ganzen Anfrage", () => {
  it("bricht eine tröpfelnde Antwort ab; danach ist die Steckdose wieder nutzbar", async () => {
    fake = await startFakeTapo({ protocol: "KLAP" });
    fake.state.trickleMs = 100;
    const client = new TapoClient({
      ...{ address: fake.address, email: "user@example.com", password: "geheim" },
      ...{ now: () => 0, timeoutMs: 400 },
    });
    await expect(client.getState()).rejects.toMatchObject({
      ...{ kind: "network", message: "Plug not reachable: no response within 0.4 s" },
    });
    fake.state.trickleMs = 0;
    await expect(client.getState()).resolves.toMatchObject({ on: false });
  });
});

describe("E-Mail des Kontos für die Discovery", () => {
  it("merkt sich die E-Mail nach dem ersten erfolgreichen Login, nie das Passwort", async () => {
    const { ctx, handle } = await plugFor({ protocol: "KLAP" });
    await handle.start?.();
    await settle(ctx);
    await waitFor(() => ctx.kvData.has(EMAIL_KEY));
    expect(ctx.kvData.get(EMAIL_KEY)).toBe("user@example.com");
    expect(JSON.stringify([...ctx.kvData.values()])).not.toContain("geheim");
    expect(ctx.lines.join("\n")).not.toContain("user@example.com");
    await handle.stop?.();
  });

  it("auch wenn das Protokoll schon im KV steht", async () => {
    const ctx = createTestDeviceContext({ id: "keller", provides: BOTH });
    ctx.kvData.set(protocolKey("keller"), "KLAP");
    const { handle } = await plugFor({ protocol: "KLAP" }, ctx);
    await handle.start?.();
    await settle(ctx);
    await waitFor(() => ctx.kvData.get(EMAIL_KEY) === "user@example.com");
    await handle.stop?.();
  });

  it("auch beim Verbindungstest (Kontext test)", async () => {
    const ctx = createTestDeviceContext({ id: "test", provides: BOTH });
    const { handle } = await plugFor({ protocol: "TPAP" }, ctx);
    expect(await handle.test?.()).toMatchObject({ ok: true });
    await waitFor(() => ctx.kvData.get(EMAIL_KEY) === "user@example.com");
  });

  it("nicht nach einem fehlgeschlagenen Login", async () => {
    fake = await startFakeTapo({ protocol: "KLAP", password: "anders" });
    const ctx = createTestDeviceContext({ id: "test" });
    const config = { host: fake.host, port: fake.port, email: "neu@example.com", password: "x" };
    const handle = await tapoPlug.create(ctx, config);
    expect(await handle.test?.()).toMatchObject({ ok: false });
    await flushPromises();
    expect(ctx.kvData.has(EMAIL_KEY)).toBe(false);
  });
});

describe("Kennung und Schutzabschaltung", () => {
  it("meldet die MAC zur Laufzeit und eine andere MAC in der nächsten Abfrage", async () => {
    const { ctx, handle, fake } = await plugFor({ protocol: "KLAP" });
    await handle.start?.();
    await settle(ctx);
    expect(ctx.identities).toEqual(["aabbccddeeff"]);
    fake.state.mac = "11:22:33:44:55:66";
    await handle.command?.("switch@1", "set", { on: true });
    expect(ctx.identities).toEqual(["aabbccddeeff", "112233445566"]);
    await handle.stop?.();
  });

  it("ohne MAC keine Kennung, weder im Test noch zur Laufzeit", async () => {
    const { ctx, handle, fake } = await plugFor({ protocol: "KLAP" });
    fake.state.mac = null;
    expect(await handle.test?.()).not.toHaveProperty("identity");
    await handle.start?.();
    await settle(ctx);
    expect(ctx.identities).toEqual([]);
    await handle.stop?.();
  });

  it.each([
    { overheated: true },
    { overheat_status: "overheated" },
    { power_protection_status: "overloaded" },
    { overcurrent_status: "lifted" },
  ])("Schutzabschaltung %o → Status error, Werte im Log", async (fields) => {
    const { ctx, handle, fake } = await plugFor({ protocol: "KLAP" });
    fake.state.info = fields;
    await handle.start?.();
    await settle(ctx);
    expect(ctx.statuses.at(-1)).toEqual({ state: "error", message: "tapo.status.protection" });
    expect(ctx.latest("switch@1")).toEqual({});
    expect(ctx.lines.join("\n")).toContain("tapo protection");
    expect(ctx.lines.join("\n")).toContain(Object.keys(fields)[0]);
    await handle.stop?.();
  });

  it("unauffällige Schutzfelder und fehlende Felder → ok", async () => {
    const { ctx, handle, fake } = await plugFor({ protocol: "KLAP" });
    fake.state.info = {
      overheated: false,
      overheat_status: "normal",
      power_protection_status: "normal",
      overcurrent_status: "normal",
    };
    await handle.start?.();
    await settle(ctx);
    expect(ctx.statuses.at(-1)?.state).toBe("ok");
    await handle.stop?.();
  });

  it("Verbindungstest gelingt auch während einer Schutzabschaltung", async () => {
    const { handle, fake } = await plugFor({ protocol: "KLAP" });
    fake.state.info = { overheated: true };
    expect(await handle.test?.()).toMatchObject({ ok: true, identity: "aabbccddeeff" });
  });
});

describe("Tapo: Debug-Log", () => {
  const linesOf = (ctx: Ctx, msg: string) =>
    ctx.lines.filter((line) => line.includes(`msg="${msg}"`));

  it.each([
    ["KLAP", undefined, "klap"],
    ["TPAP", undefined, "tpap-after-403"],
    ["TPAP", "TPAP", "stored"],
    ["KLAP", "KLAP", "stored"],
  ] as const)("%s mit gespeichertem %s: Sitzung mit Grund %s", async (protocol, stored, reason) => {
    const ctx = createTestDeviceContext({ id: "keller", provides: BOTH });
    if (stored) ctx.kvData.set(protocolKey("keller"), stored);
    const { handle } = await plugFor({ protocol }, ctx);
    await handle.start?.();
    await settle(ctx);
    expect(linesOf(ctx, "tapo session opened")).toEqual([
      `level=debug msg="tapo session opened" protocol=${protocol} reason=${reason}`,
    ]);
    await handle.stop?.();
  });

  it("loggt eine abgelehnte Sitzung, die Quelle der Leistung nur beim Wechsel, nie Zugangsdaten", async () => {
    const { ctx, handle, fake } = await plugFor({ protocol: "TPAP" });
    await handle.start?.();
    await settle(ctx);
    await handle.command?.("switch@1", "set", { on: true });
    fake.state.dropSessions();
    await handle.command?.("switch@1", "set", { on: false });
    fake.state.energyPower = false;
    await handle.command?.("switch@1", "set", { on: true });
    await handle.command?.("switch@1", "set", { on: true });
    expect(linesOf(ctx, "tapo session rejected")).toHaveLength(1);
    expect(linesOf(ctx, "tapo session rejected")[0]).toMatch(
      /^level=debug msg="tapo session rejected" method=set_device_info code=-?\d+$/,
    );
    expect(linesOf(ctx, "tapo session opened")).toHaveLength(2);
    expect(linesOf(ctx, "tapo power source")).toEqual([
      'level=debug msg="tapo power source" source=get_energy_usage',
      'level=debug msg="tapo power source" source=get_current_power',
    ]);
    const log = ctx.lines.join("\n");
    expect(log).not.toContain("user@example.com");
    expect(log).not.toContain("geheim");
    await handle.stop?.();
  });

  it("nennt eine unlesbare Antwort ohne ihre Bytes, im Fehler, im Status und im Log", async () => {
    const ctx = createTestDeviceContext({ id: "keller", provides: BOTH });
    fake = await startFakeTapo({ protocol: "KLAP" });
    fake.state.garbled = true;
    const config = {
      host: fake.host,
      port: fake.port,
      email: "user@example.com",
      password: "geheim",
    };
    const handle = await tapoPlug.create(ctx, config);
    await handle.start?.();
    await settle(ctx);
    expect(ctx.statuses.at(-1)?.state).toBe("error");
    await expect(handle.command?.("switch@1", "set", { on: true })).rejects.toThrow(
      /^Response is not a JSON object$/,
    );
    const texts = [...ctx.lines, ...ctx.statuses.map((status) => status.message ?? "")];
    expect(texts.join("\n")).toContain("Response is not a JSON object");
    // Keine Steuer- oder Ersatzzeichen aus den Binärdaten
    const unreadable = (text: string) =>
      [...text].some((char) => char.charCodeAt(0) < 0x20 || char === "\ufffd");
    expect(texts.filter(unreadable)).toEqual([]);
    await handle.stop?.();
  });

  it("loggt Beginn, andere Werte und Ende einer Schutzabschaltung", async () => {
    const { ctx, handle, fake } = await plugFor({ protocol: "KLAP" });
    fake.state.info = { overheated: true };
    await handle.start?.();
    await settle(ctx);
    fake.state.info = { overheated: true, overcurrent_status: "lifted" };
    await handle.command?.("switch@1", "set", { on: false });
    fake.state.info = {};
    await handle.command?.("switch@1", "set", { on: false });
    expect(linesOf(ctx, "tapo protection").map((line) => line.split(" ")[0])).toEqual([
      "level=warn",
      "level=debug",
    ]);
    expect(linesOf(ctx, "tapo protection cleared")).toHaveLength(1);
    expect(linesOf(ctx, "tapo protection cleared")[0]).toMatch(/^level=info .* failures=\d+$/);
    await handle.stop?.();
  });
});
