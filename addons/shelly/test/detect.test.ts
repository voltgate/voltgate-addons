import { describe, expect, it } from "vitest";
import type { ShellyInfo } from "../src/client.js";
import { detect, modelName } from "../src/detect.js";

const SWITCH = "switch@1";
const METER = "meter.power@1";

const gen2 = (app: string): ShellyInfo => ({
  ...{ gen: 2, id: "x", mac: "AA", model: "M", app, fw: "1.4.4", name: null, auth: false },
});
const gen1 = (type: string): ShellyInfo => ({
  ...{ gen: 1, id: "x", mac: "AA", model: type, app: type, fw: "v1.14.0", name: null },
  auth: false,
});

const sw = (apower?: number) => ({
  id: 0,
  output: false,
  ...(apower === undefined ? {} : { apower }),
});

describe("detect (Gen2+)", () => {
  it("Plus Plug S: schalten und messen", () => {
    expect(detect(gen2("PlusPlugS"), { "switch:0": sw(12) }, 0)).toEqual({
      provides: [SWITCH, METER],
      channels: 1,
      model: "Shelly Plus Plug S",
    });
  });

  it("Plus 1 ohne Messung: nur schalten", () => {
    expect(detect(gen2("Plus1"), { "switch:0": sw() }, 0)).toMatchObject({
      provides: [SWITCH],
      model: "Shelly Plus 1",
    });
  });

  it("Plus 2PM: zwei Kanäle, Kanal 2 fehlt", () => {
    const status = { "switch:0": sw(1), "switch:1": sw(2), sys: {} };
    expect(detect(gen2("Plus2PM"), status, 1)).toMatchObject({
      provides: [SWITCH, METER],
      channels: 2,
    });
    expect(detect(gen2("Plus2PM"), status, 2)).toEqual({ error: "channel", channels: 2 });
  });

  it("Pro 3EM: messen, ein Kanal", () => {
    const status = { "em:0": { total_act_power: 1 }, "emdata:0": {} };
    expect(detect(gen2("Pro3EM"), status, 0)).toEqual({
      provides: [METER],
      channels: 1,
      model: "Shelly Pro 3EM",
    });
  });

  it("Pro EM (em1) und PM Mini (pm1): messen", () => {
    const em1 = { "em1:0": {}, "em1:1": {}, "em1data:0": {}, "em1data:1": {} };
    expect(detect(gen2("ProEM"), em1, 1)).toMatchObject({ provides: [METER], channels: 2 });
    expect(detect(gen2("PlusPMMini"), { "pm1:0": { apower: 3 } }, 0)).toEqual({
      provides: [METER],
      channels: 1,
      model: "Shelly Plus PM Mini",
    });
  });

  it("ohne Schalter und Zähler: nicht unterstützt", () => {
    expect(detect(gen2("PlusI4"), { "input:0": {} }, 0)).toEqual({ error: "unsupported" });
  });
});

describe("detect (Gen1)", () => {
  const relay = { ison: false };
  const meter = { power: 0, total: 0 };

  it("SHSW-1 meldet meters[], misst aber nicht", () => {
    const status = { relays: [relay], meters: [meter] };
    expect(detect(gen1("SHSW-1"), status, 0)).toEqual({
      provides: [SWITCH],
      channels: 1,
      model: "Shelly 1",
    });
  });

  it("SHSW-PM und SHPLG-S: schalten und messen", () => {
    const status = { relays: [relay], meters: [meter] };
    expect(detect(gen1("SHSW-PM"), status, 0)).toMatchObject({
      provides: [SWITCH, METER],
      model: "Shelly 1PM",
    });
    expect(detect(gen1("SHPLG-S"), status, 0)).toMatchObject({
      provides: [SWITCH, METER],
      model: "Shelly Plug S",
    });
  });

  it("SHEM-3: messen, die drei Phasen als ein Kanal", () => {
    const status = { relays: [relay], emeters: [meter, meter, meter] };
    expect(detect(gen1("SHEM-3"), status, 0)).toEqual({
      provides: [METER],
      channels: 1,
      model: "Shelly 3EM",
    });
    expect(detect(gen1("SHEM-3"), status, 1)).toEqual({ error: "channel", channels: 1 });
  });
});

describe("modelName", () => {
  it.each([
    ["PlusPlugS", "Shelly Plus Plug S"],
    ["Pro3EM", "Shelly Pro 3EM"],
    ["PlugSG3", "Shelly Plug S G3"],
    ["Mini1PMG3", "Shelly Mini 1PM G3"],
    ["Plus2PM", "Shelly Plus 2PM"],
    ["plus-x", "Shelly plus-x"],
  ])("Gen2+ %s → %s", (app, name) => {
    expect(modelName(gen2(app))).toBe(name);
  });

  it("Gen1 über die Tabelle, sonst der Typ", () => {
    expect(modelName(gen1("SHPLG-S"))).toBe("Shelly Plug S");
    expect(modelName(gen1("SHEM-3"))).toBe("Shelly 3EM");
    expect(modelName(gen1("SHXY-9"))).toBe("Shelly SHXY-9");
  });

  it("kürzt auf 80 Zeichen", () => {
    expect(modelName(gen2("x".repeat(100)))).toHaveLength(80);
  });
});
