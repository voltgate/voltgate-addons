import { createTestDeviceContext, FakeClock, flushPromises } from "@voltgate/sdk/testing";
import { afterEach, describe, expect, it } from "vitest";
import { baseUrl, parseInfo } from "../src/client.js";
import { shelly, type ShellyConfig } from "../src/devices.js";
import { digestHeader, digestResponse, parseChallenge } from "../src/digest.js";
import { identify } from "../src/discover.js";
import { meterFlags, meterOfGen1, meterOfGen2, wattMinutesToWh } from "../src/readings.js";
import { startFakeShelly, type FakeShelly, type FakeShellyOptions } from "./fake-shelly.js";

let fake: FakeShelly | undefined;

afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

const BOTH = ["switch@1", "meter.power@1"];

/** Gerät wie nach dem Test: Zähler nur `meter.power@1`, sonst schalten und messen */
async function deviceFor(
  options: FakeShellyOptions,
  config: Partial<ShellyConfig> = {},
  provides = options.kind === "em" ? ["meter.power@1"] : BOTH,
  clock = new FakeClock(),
) {
  fake = await startFakeShelly(options);
  const ctx = createTestDeviceContext({ type: "shelly", provides, clock });
  const full = { host: fake.host, port: fake.port, ...config };
  const handle = await shelly.create(ctx, full);
  return { ctx, handle, fake, clock };
}

/** Wartet auf die erste Abfrage (echte HTTP-Anfragen an den Fake) */
async function settle(ctx: ReturnType<typeof createTestDeviceContext>, count = 1) {
  for (let i = 0; i < 200 && ctx.statuses.length < count; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    await flushPromises();
  }
}

describe("Digest-Auth (RFC 7616)", () => {
  // Beispiel aus RFC 7616 Abschnitt 3.9.1
  const input = {
    method: "GET",
    uri: "/dir/index.html",
    user: "Mufasa",
    password: "Circle of Life",
  };
  const cnonce = "f2/wE4q74E6zIJEtWaHKaf5wv/H5QzzpXusqGemxURZJ";
  const nonce = "7ypf/xlj9XXwfDPEoM4URrv/xwf94BcCAzFZH4GiTo0v";

  it("berechnet die Antworten des RFC-Beispiels für SHA-256 und MD5", () => {
    const realm = "http-auth@example.org";
    const sha = { realm, nonce, qop: "auth", algorithm: "SHA-256" };
    expect(digestResponse({ ...input, challenge: sha }, cnonce, "00000001")).toBe(
      "753927fa0e85d155564e2e272a28d1802ca10daf4496794697cf8db5856cb6c1",
    );
    const md5 = { ...sha, algorithm: "MD5" };
    expect(digestResponse({ ...input, challenge: md5 }, cnonce, "00000001")).toBe(
      "8ca523f5e9506fed4657c9700eebdbec",
    );
  });

  it("liest die Challenge und baut den Header", () => {
    const challenge = parseChallenge(
      'Digest qop="auth", realm="shellyplus1-abc", nonce="60dc59c6", algorithm=SHA-256',
    );
    expect(challenge).toMatchObject({ realm: "shellyplus1-abc", nonce: "60dc59c6", qop: "auth" });
    expect(parseChallenge('Basic realm="x"')).toBeNull();
    const header = digestHeader({ ...input, challenge: challenge!, cnonce: "c", nc: 2 });
    expect(header).toMatch(/^Digest username="Mufasa", realm="shellyplus1-abc", /);
    expect(header).toContain("nc=00000002");
  });
});

describe("Shelly Gen2", () => {
  it("liest Zustand und Leistung, schaltet und meldet den neuen Zustand", async () => {
    const { ctx, handle, fake } = await deviceFor({ gen: 2, load: 1800 });
    await handle.start?.();
    await settle(ctx);
    expect(ctx.latest("switch@1")).toEqual({ on: false });
    expect(ctx.latest("meter.power@1")).toEqual({ power: 0, energyImport: 1234.5 });
    await handle.command?.("switch@1", "set", { on: true });
    expect(fake.state.on).toBe(true);
    expect(ctx.latest("switch@1")).toEqual({ on: true });
    expect(ctx.latest("meter.power@1").power).toBe(1800);
    expect(fake.state.requests).toContain("Switch.Set");
    await handle.stop?.();
  });

  it("meldet sich mit Digest-Auth an und meldet ein falsches Passwort", async () => {
    const { ctx, handle, fake } = await deviceFor(
      { gen: 2, password: "geheim" },
      {
        password: "geheim",
      },
    );
    await handle.start?.();
    await settle(ctx);
    expect(ctx.statuses.at(-1)).toEqual({ state: "ok", message: undefined });
    await handle.stop?.();
    const wrong = await shelly.create(ctx, {
      ...{ host: fake.host, port: fake.port, password: "falsch" },
    });
    expect(await wrong.test?.()).toMatchObject({ ok: false, message: { key: "shelly.test.auth" } });
    const missing = await shelly.create(ctx, { host: fake.host, port: fake.port });
    expect(await missing.test?.()).toMatchObject({
      ok: false,
      message: { key: "shelly.test.auth" },
    });
  });

  it("testet die Verbindung und erkennt Fähigkeiten, Kanäle und Modell", async () => {
    const { handle } = await deviceFor({ gen: 2 });
    const model = "Shelly Plug S G3";
    expect(await handle.test?.()).toEqual({
      ok: true,
      message: { key: "shelly.test.ok", params: { model, channels: 1, gen: 2, fw: "1.4.4" } },
      provides: BOTH,
      model,
      identity: "aabbccddeeff",
    });
  });

  it("meldet einen fehlenden Kanal", async () => {
    fake = await startFakeShelly({ gen: 2 });
    const ctx = createTestDeviceContext({ type: "shelly", provides: BOTH });
    const handle = await shelly.create(ctx, { host: fake.host, port: fake.port, channel: 1 });
    expect(await handle.test?.()).toEqual({
      ok: false,
      message: { key: "shelly.test.channel", params: { channel: 1, channels: 1 } },
    });
  });

  it("fragt eine Verbindung nur zum Messen ohne Switch.GetStatus ab und schaltet nicht", async () => {
    const { ctx, handle, fake } = await deviceFor({ gen: 2, load: 700 }, {}, ["meter.power@1"]);
    fake.state.on = true;
    await handle.start?.();
    await settle(ctx);
    expect(ctx.latest("meter.power@1")).toMatchObject({ power: 700 });
    expect(ctx.latest("switch@1")).toEqual({});
    expect("command" in handle).toBe(false);
    expect(fake.state.requests).not.toContain("Switch.GetStatus");
    await handle.stop?.();
  });

  it("meldet ohne meter.power@1 nur den Schaltzustand", async () => {
    const { ctx, handle } = await deviceFor({ gen: 2, load: 700 }, {}, ["switch@1"]);
    await handle.start?.();
    await settle(ctx);
    expect(ctx.latest("switch@1")).toEqual({ on: false });
    expect(ctx.latest("meter.power@1")).toEqual({});
    await handle.stop?.();
  });

  it("liest einen Pro 3EM als Zähler (Summe, Bezug und Einspeisung)", async () => {
    const { ctx, handle } = await deviceFor({ gen: 2, kind: "em", load: 3000 });
    await handle.start?.();
    await settle(ctx);
    expect(ctx.latest("meter.power@1")).toEqual({
      power: 3000,
      energyImport: 1234.5,
      energyExport: 42,
    });
    await handle.stop?.();
  });

  it("erkennt mDNS-Treffer über GET /shelly", async () => {
    fake = await startFakeShelly({ gen: 2 });
    const service = {
      name: fake.id,
      type: "_shelly._tcp",
      host: `${fake.id}.local`,
      addresses: [fake.host],
      port: fake.port,
      txt: { gen: "2", app: "PlugSG3" },
    };
    expect(await identify(service)).toEqual({
      type: "shelly",
      name: "Fake Plug",
      host: fake.host,
      mac: fake.mac,
      config: { host: fake.host, port: fake.port },
      details: { model: "S3PL-00112EU", gen: 2, fw: "1.4.4" },
    });
    expect(await identify({ ...service, addresses: [] })).toBeNull();
  });

  it("ordnet auch einen Pro 3EM dem Typ shelly zu", async () => {
    fake = await startFakeShelly({ gen: 2, kind: "em" });
    const service = {
      ...{ name: fake.id, type: "_shelly._tcp", host: `${fake.id}.local` },
      ...{ addresses: [fake.host], port: fake.port, txt: { gen: "2", app: "Pro3EM" } },
    };
    expect(await identify(service)).toMatchObject({ type: "shelly" });
  });

  it("meldet einen nicht erreichbaren Shelly als Fehler", async () => {
    fake = await startFakeShelly({ gen: 2 });
    const port = fake.port;
    await fake.close();
    fake = undefined;
    const ctx = createTestDeviceContext({ provides: BOTH });
    const handle = await shelly.create(ctx, { host: "127.0.0.1", port });
    await handle.start?.();
    await settle(ctx);
    expect(ctx.statuses.at(-1)?.state).toBe("error");
    expect(ctx.lines.some((line) => line.includes("device poll failed"))).toBe(true);
    await handle.stop?.();
  });
});

describe("Shelly Gen1", () => {
  it("liest Relais und Leistung, rechnet Wattminuten in Wh um und schaltet", async () => {
    const { ctx, handle, fake } = await deviceFor(
      { gen: 1, password: "pw", load: 500 },
      {
        password: "pw",
        standbyPower: 2,
      },
    );
    await handle.start?.();
    await settle(ctx);
    expect(ctx.latest("meter.power@1")).toEqual({ power: 0, energyImport: 1234.5 });
    await handle.command?.("switch@1", "set", { on: true });
    expect(fake.state.requests).toContain("GET /relay/0?turn=on");
    expect(ctx.latest("switch@1")).toEqual({ on: true });
    expect(ctx.latest("meter.power@1").power).toBe(500);
    // Standby-Leistung zählt als 0 W
    fake.state.load = 1.5;
    await handle.command?.("switch@1", "set", { on: true });
    expect(ctx.latest("meter.power@1").power).toBe(0);
    expect(await handle.test?.()).toMatchObject({
      ok: true,
      message: { params: { model: "Shelly 1PM", gen: 1, fw: "v1.14.0" } },
      provides: BOTH,
      model: "Shelly 1PM",
    });
    await handle.stop?.();
  });

  it("verlangt Basic-Auth, wenn das Gerät sie aktiviert hat", async () => {
    const { handle } = await deviceFor({ gen: 1, password: "pw" });
    expect(await handle.test?.()).toMatchObject({
      ok: false,
      message: { key: "shelly.test.auth" },
    });
  });

  it("summiert die Phasen eines 3EM", async () => {
    const { ctx, handle } = await deviceFor({ gen: 1, kind: "em", load: 900 });
    await handle.start?.();
    await settle(ctx);
    const meter = ctx.latest("meter.power@1");
    expect(meter.power).toBeCloseTo(900);
    expect(meter.energyImport).toBeCloseTo(1234.5);
    expect(meter.energyExport).toBe(30);
    await handle.stop?.();
  });
});

describe("Unvollständige Antworten", () => {
  it("Gen2: switch ohne output meldet error statt „aus“", async () => {
    const { ctx, handle, fake } = await deviceFor({ gen: 2 });
    fake.state.withoutOutput = true;
    await handle.start?.();
    await settle(ctx);
    expect(ctx.statuses.at(-1)).toMatchObject({
      state: "error",
      message: expect.stringContaining("switch:0 without output"),
    });
    expect(ctx.published.some((entry) => entry.capability === "switch@1")).toBe(false);
    await handle.stop?.();
  });

  it.each([
    ["is_valid: false", { is_valid: false }, "emeter 1 is not valid"],
    ["ohne power", { power: undefined }, "emeter 1 without power"],
  ])(
    "3EM mit %s an einer Phase meldet error statt einer kleineren Summe",
    async (_, patch, text) => {
      const { ctx, handle, fake } = await deviceFor({ gen: 1, kind: "em", load: 900 });
      fake.state.phasePatches = [{}, patch, {}];
      await handle.start?.();
      await settle(ctx);
      expect(ctx.statuses.at(-1)).toMatchObject({
        state: "error",
        message: expect.stringContaining(text),
      });
      expect(ctx.published.some((entry) => entry.capability === "meter.power@1")).toBe(false);
      await handle.stop?.();
    },
  );

  it("3EM ohne Energiezähler an einer Phase bleibt gültig", () => {
    const phase = { power: 100, total: 10, total_returned: 1, is_valid: true };
    const status = { emeters: [phase, { power: 100, is_valid: true }, phase] };
    expect(meterOfGen1(status, 0)).toEqual({
      ...{ power: 300, energyImport: 20, energyExport: 2, flags: [] },
    });
  });

  it("Gen1-PM mit is_valid: false meldet einen Fehler", () => {
    expect(() => meterOfGen1({ meters: [{ power: 5, is_valid: false }] }, 0)).toThrow(
      "meter 0 is not valid",
    );
  });
});

describe("Fehlermeldungen eines Zählers (Gen2+)", () => {
  it.each([
    ["ct_type_not_set", { errors: ["ct_type_not_set"] }],
    ["power_meter_failure", { errors: ["power_meter_failure"] }],
    ["b:out_of_range:current", { b_errors: ["out_of_range:current"] }],
  ])("Pro 3EM mit %s: Status error, kein neuer Wert", async (flag, emErrors) => {
    const { ctx, handle, fake } = await deviceFor({ gen: 2, kind: "em", load: 900 });
    fake.state.emErrors = emErrors;
    await handle.start?.();
    await settle(ctx);
    expect(ctx.statuses.at(-1)).toMatchObject({
      state: "error",
      message: expect.stringContaining(flag),
    });
    expect(ctx.published.some((entry) => entry.capability === "meter.power@1")).toBe(false);
    await handle.stop?.();
  });

  it("Hinweise lassen den Wert gelten: eine Zeile beim Beginn, eine beim Ende", async () => {
    const { ctx, handle, fake, clock } = await deviceFor({ gen: 2, kind: "em", load: 900 });
    const polls = () => ctx.published.filter((each) => each.capability === "meter.power@1").length;
    const poll = async () => {
      const before = polls();
      clock.advance(5000);
      for (let i = 0; i < 200 && polls() === before; i++) {
        await new Promise((resolve) => setImmediate(resolve));
        await flushPromises();
      }
      expect(polls()).toBe(before + 1);
    };
    await handle.start?.();
    await settle(ctx);
    fake.state.emErrors = { errors: ["phase_sequence"], a_errors: ["out_of_range:voltage"] };
    await poll();
    await poll();
    expect(ctx.latest("meter.power@1").power).toBe(900);
    expect(ctx.statuses.at(-1)?.state).toBe("ok");
    fake.state.emErrors = {};
    await poll();
    await poll();
    expect(ctx.lines.filter((line) => line.includes("shelly meter flags"))).toEqual([
      'level=warn msg="shelly meter flags" flags="phase_sequence, a:out_of_range:voltage"',
      'level=info msg="shelly meter flags cleared"',
    ]);
    await handle.stop?.();
  });

  it("trennt Fehler und Hinweise je Komponente und Phase", () => {
    const em1 = { "em1:1": { act_power: 5, errors: ["out_of_range:act_power"] } };
    expect(meterFlags(em1, 1)).toEqual({ failures: ["out_of_range:act_power"], notes: [] });
    expect(() => meterOfGen2(em1, 1)).toThrow("Meter reports out_of_range:act_power");
    const pm1 = { "pm1:0": { apower: 7, errors: ["out_of_range:apower", "out_of_range:voltage"] } };
    expect(meterFlags(pm1, 0)).toEqual({
      failures: ["out_of_range:apower"],
      notes: ["out_of_range:voltage"],
    });
    const em = {
      "em:0": {
        total_act_power: 5,
        a_errors: ["out_of_range:active_power", "out_of_range:aprt_power"],
        n_errors: ["out_of_range:current"],
        errors: ["neu"],
      },
    };
    expect(meterFlags(em, 0)).toEqual({
      failures: ["a:out_of_range:active_power"],
      notes: ["neu", "a:out_of_range:aprt_power", "n:out_of_range:current"],
    });
  });
});

describe("Kennung und Schutzabschaltung", () => {
  it.each([1, 2] as const)("Gen%s: meldet die MAC als Kennung, normalisiert", async (gen) => {
    const { ctx, handle } = await deviceFor({ gen });
    await handle.start?.();
    await settle(ctx);
    expect(ctx.identities).toEqual(["aabbccddeeff"]);
    expect(await handle.test?.()).toMatchObject({ ok: true, identity: "aabbccddeeff" });
    await handle.stop?.();
  });

  it("meldet eine andere MAC unter derselben Adresse mit der nächsten Abfrage", async () => {
    const { ctx, handle, fake } = await deviceFor({ gen: 2 });
    await handle.start?.();
    await settle(ctx);
    fake.state.mac = "11:22:33:44:55:66";
    await handle.command?.("switch@1", "set", { on: true });
    expect(ctx.identities).toEqual(["aabbccddeeff", "112233445566"]);
    await handle.stop?.();
  });

  it("meldet auch einen Zähler mit seiner MAC", async () => {
    const { ctx, handle } = await deviceFor({ gen: 2, kind: "em" });
    await handle.start?.();
    await settle(ctx);
    expect(ctx.identities).toEqual(["aabbccddeeff"]);
    await handle.stop?.();
  });

  it.each([
    [2, ["overpower"]],
    [2, ["overtemp", "overvoltage"]],
    [1, ["overpower"]],
    [1, ["overtemp"]],
  ] as const)("Gen%s mit %j: Status error, kein Befehl, Werte im Log", async (gen, errors) => {
    const { ctx, handle, fake } = await deviceFor({ gen });
    fake.state.errors = [...errors];
    await handle.start?.();
    await settle(ctx);
    expect(ctx.statuses.at(-1)).toEqual({ state: "error", message: "shelly.status.protection" });
    expect(ctx.published).toEqual([]);
    expect(ctx.lines.filter((line) => line.includes("shelly protection"))).toHaveLength(1);
    await handle.stop?.();
  });

  it("ohne Felder bzw. mit leerer Liste ist das Gerät ok", async () => {
    for (const gen of [1, 2] as const) {
      const { ctx, handle } = await deviceFor({ gen });
      await handle.start?.();
      await settle(ctx);
      expect(ctx.statuses.at(-1)).toEqual({ state: "ok", message: undefined });
      await handle.stop?.();
      await fake?.close();
    }
    fake = undefined;
  });
});

describe("Umrechnungen", () => {
  it("rechnet Wattminuten in Wh und liest Gen2-Komponenten", () => {
    expect(wattMinutesToWh(6000)).toBe(100);
    expect(wattMinutesToWh(null)).toBeNull();
    const em1 = {
      "em1:1": { act_power: 120 },
      "em1data:1": { total_act_energy: 5, total_act_ret_energy: 1 },
    };
    expect(meterOfGen2(em1, 1)).toMatchObject({ power: 120, energyImport: 5, energyExport: 1 });
    const pm1 = { "pm1:0": { apower: 7, aenergy: { total: 9 }, ret_aenergy: { total: 0 } } };
    expect(meterOfGen2(pm1, 0)).toMatchObject({ power: 7, energyImport: 9, energyExport: 0 });
    expect(() => meterOfGen2({}, 0)).toThrow(/power value/);
    expect(meterOfGen1({ meters: [{ power: 3, total: 120 }] }, 0)).toEqual({
      power: 3,
      energyImport: 2,
      energyExport: null,
      flags: [],
    });
  });

  it("vereinheitlicht /shelly von Gen1 und Gen2+", () => {
    expect(parseInfo({ type: "SHPLG-S", mac: "A1", fw: "x/v1.9.3-g1", auth: false })).toMatchObject(
      {
        gen: 1,
        id: "shplg-s-a1",
        fw: "v1.9.3",
      },
    );
    expect(baseUrl({ host: "fe80::1", port: 8080 })).toBe("http://[fe80::1]:8080");
    expect(baseUrl({ host: "192.168.1.5", port: 80 })).toBe("http://192.168.1.5");
  });
});

describe("Shelly: Debug-Log", () => {
  const linesOf = (ctx: ReturnType<typeof createTestDeviceContext>, msg: string) =>
    ctx.lines.filter((line) => line.includes(`msg="${msg}"`));

  it("loggt Gerät, Digest-Challenge und Erkennung, nie das Passwort", async () => {
    const { ctx, handle } = await deviceFor(
      { gen: 2, password: "geheim-123" },
      { password: "geheim-123" },
    );
    await handle.start?.();
    await settle(ctx);
    await handle.test?.();
    await handle.test?.();
    expect(linesOf(ctx, "shelly digest challenge")).toEqual([
      'level=debug msg="shelly digest challenge" method=Shelly.GetStatus',
    ]);
    expect(linesOf(ctx, "shelly device")).toHaveLength(1);
    expect(linesOf(ctx, "shelly device")[0]).toMatch(
      /^level=debug msg="shelly device" gen=2 app=\S+ fw=\S+ auth=true$/,
    );
    expect(linesOf(ctx, "shelly detected")).toEqual([
      'level=debug msg="shelly detected" gen=2 channel=0 channels=1 provides=switch@1,meter.power@1',
      'level=debug msg="shelly detected" gen=2 channel=0 channels=1 provides=switch@1,meter.power@1',
    ]);
    expect(ctx.lines.join("\n")).not.toContain("geheim-123");
    await handle.stop?.();
  });

  it("loggt einen Kanal, den es nicht gibt", async () => {
    const { ctx, handle } = await deviceFor({ gen: 2 }, { channel: 3 });
    await handle.test?.();
    expect(linesOf(ctx, "shelly detected")).toEqual([
      'level=debug msg="shelly detected" gen=2 channel=3 error=channel',
    ]);
  });

  it("loggt die Standby-Unterdrückung nur, wenn sie beginnt oder endet", async () => {
    const { ctx, handle, fake } = await deviceFor({ gen: 2, load: 1.5 }, { standbyPower: 3 });
    await handle.start?.();
    await settle(ctx);
    await handle.command?.("switch@1", "set", { on: true });
    fake.state.load = 1.8;
    await handle.command?.("switch@1", "set", { on: true });
    fake.state.load = 40;
    await handle.command?.("switch@1", "set", { on: true });
    expect(linesOf(ctx, "shelly standby")).toEqual([
      'level=debug msg="shelly standby" suppressed=false power=0 standby=3',
      'level=debug msg="shelly standby" suppressed=true power=1.5 standby=3',
      'level=debug msg="shelly standby" suppressed=false power=40 standby=3',
    ]);
    await handle.stop?.();
  });

  it("loggt Beginn, andere Werte und Ende einer Schutzabschaltung", async () => {
    const { ctx, handle, fake } = await deviceFor({ gen: 2 });
    fake.state.errors = ["overpower"];
    await handle.start?.();
    await settle(ctx);
    // Befehl mit Abfrage danach (`refresh`); die Abfrage scheitert an der Schutzabschaltung
    await handle.command?.("switch@1", "set", { on: true });
    fake.state.errors = ["overpower", "overtemp"];
    await handle.command?.("switch@1", "set", { on: false });
    fake.state.errors = [];
    await handle.command?.("switch@1", "set", { on: false });
    expect(linesOf(ctx, "shelly protection").map((line) => line.split(" ")[0])).toEqual([
      "level=warn",
      "level=debug",
    ]);
    expect(linesOf(ctx, "shelly protection cleared")).toHaveLength(1);
    expect(linesOf(ctx, "shelly protection cleared")[0]).toMatch(/^level=info .* failures=\d+$/);
    await handle.stop?.();
  });
});
