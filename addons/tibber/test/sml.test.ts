import { describe, expect, it } from "vitest";
import { crc16X25, extractFrames, readMeter } from "../src/sml.js";
import { bytes, DZG_NEGATIVE, DZG_POSITIVE, EMH_ED300L } from "./sml-dumps.js";

describe("SML", () => {
  it("berechnet CRC16/X.25 (Prüfwert 0x906e für „123456789“)", () => {
    expect(crc16X25(new TextEncoder().encode("123456789"))).toBe(0x906e);
  });

  it("liest Bezug, Einspeisung und Leistung (Bezug positiv)", () => {
    expect(readMeter(bytes(DZG_POSITIVE))).toEqual({
      energyImport: 13130.4,
      energyExport: 1499708.5,
      power: 6.77,
      crcErrors: 0,
    });
  });

  it("liest negative Leistung bei Einspeisung", () => {
    expect(readMeter(bytes(DZG_NEGATIVE))).toMatchObject({
      energyImport: 13232.9,
      energyExport: 1500321.3,
      power: -105.5,
    });
  });

  it("meldet fehlende Kennzahlen als null", () => {
    expect(readMeter(bytes(EMH_ED300L))).toEqual({
      energyImport: 17243675.6,
      energyExport: null,
      power: null,
      crcErrors: 0,
    });
  });

  it("verwirft Rahmen mit falscher CRC und nimmt den letzten gültigen", () => {
    const broken = bytes(DZG_NEGATIVE);
    broken[100] ^= 0xff;
    expect(() => readMeter(broken)).toThrow("No valid SML frame (CRC errors: 1)");
    const both = new Uint8Array([...bytes(DZG_POSITIVE), ...broken]);
    expect(readMeter(both)).toMatchObject({ power: 6.77, crcErrors: 1 });
  });

  it("findet Rahmen zwischen Rauschen, auch unvollständige am Ende", () => {
    const frame = bytes(DZG_POSITIVE);
    const noise = new Uint8Array([0x00, 0x1b, 0x42]);
    const data = new Uint8Array([...noise, ...frame, ...noise, ...frame.subarray(0, 50)]);
    expect(extractFrames(data).frames).toHaveLength(1);
  });

  it("hebt verdoppelte Escape-Sequenzen in den Nutzdaten auf", () => {
    // Rahmen mit Octet-String 1b1b1b1b (escaped als 1b1b1b1b 1b1b1b1b) und eigener CRC
    const head = [
      0x1b, 0x1b, 0x1b, 0x1b, 1, 1, 1, 1, 0x05, 0x1b, 0x1b, 0x1b, 0x1b, 0x1b, 0x1b, 0x1b, 0x1b,
    ];
    const body = [...head, 0x00, 0x00, 0x00, 0x1b, 0x1b, 0x1b, 0x1b, 0x1a, 0x03];
    const crc = crc16X25(Uint8Array.from(body));
    const frames = extractFrames(Uint8Array.from([...body, crc & 0xff, crc >> 8])).frames;
    expect(Array.from(frames[0])).toEqual([0x05, 0x1b, 0x1b, 0x1b, 0x1b]);
  });
});
