// TDP-Pakete und Antworten (rein); Testvektor aus python-kasa (`DISCOVERY_QUERY_2`)
import { describe, expect, it } from "vitest";
import { crc32 } from "node:zlib";
import {
  buildPacket,
  buildProbe,
  parseAnswer,
  plainModel,
  skipReason,
  toDiscovered,
  type TdpAnswer,
} from "../src/tdp.js";
import { BULB_ANSWER, plugAnswer } from "./fake-tdp.js";

const PEM = "-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n";

function packetOf(body: unknown): Buffer {
  const json = typeof body === "string" ? body : JSON.stringify(body);
  return Buffer.concat([Buffer.alloc(16), Buffer.from(json)]);
}

function answerOf(result: Record<string, unknown>): TdpAnswer {
  const answer = parseAnswer(packetOf({ error_code: 0, result }));
  if (!answer) throw new Error("Antwort nicht lesbar");
  return answer;
}

describe("TDP-Anfrage", () => {
  it("ergibt mit leerem Body, Flags 0 und Seriennummer 0 den Testvektor von python-kasa", () => {
    const packet = buildPacket(Buffer.alloc(0), 0, Buffer.alloc(4));
    expect(packet.toString("hex")).toBe("020000010000000000000000463cb5d3");
  });

  it("baut den Probe mit Schlüssel: Header, Länge, Flags 0x11 und CRC über das ganze Paket", () => {
    const serial = Buffer.from([1, 2, 3, 4]);
    const packet = buildProbe(PEM, serial);
    const body = packet.subarray(16);
    expect(JSON.parse(body.toString())).toEqual({ params: { rsa_key: PEM } });
    expect([...packet.subarray(0, 4)]).toEqual([2, 0, 0, 1]);
    expect(packet.readUInt16BE(4)).toBe(body.length);
    expect(packet.readUInt8(6)).toBe(0x11);
    expect(packet.readUInt8(7)).toBe(0);
    expect([...packet.subarray(8, 12)]).toEqual([1, 2, 3, 4]);
    const copy = Buffer.from(packet);
    copy.writeUInt32BE(0x5a6b7c8d, 12);
    expect(packet.readUInt32BE(12)).toBe(crc32(copy));
  });
});

describe("TDP-Antworten", () => {
  it("liest die Felder einer P110 und ignoriert den Rest", () => {
    expect(answerOf(plugAnswer())).toEqual({
      ...{ deviceType: "SMART.TAPOPLUG", model: "P110(EU)", ip: "192.168.178.117" },
      ...{ mac: "BC-07-1D-00-00-01", factoryDefault: false, encryptType: "KLAP", httpPort: 80 },
    });
  });

  it("liefert null für kaputtes JSON, Fehlercodes und fehlende Pflichtfelder", () => {
    expect(parseAnswer(Buffer.alloc(16))).toBeNull();
    expect(parseAnswer(packetOf("{kaputt"))).toBeNull();
    expect(parseAnswer(packetOf({ error_code: -1, result: plugAnswer() }))).toBeNull();
    expect(parseAnswer(packetOf({ error_code: 0 }))).toBeNull();
    expect(parseAnswer(packetOf({ error_code: 0, result: plugAnswer({ ip: "nope" }) }))).toBeNull();
    const noModel = plugAnswer({ device_model: undefined });
    expect(parseAnswer(packetOf({ error_code: 0, result: noModel }))).toBeNull();
  });

  it("filtert Lampen, AES-Firmware und Geräte im Werkszustand", () => {
    expect(skipReason(answerOf(plugAnswer()))).toBeNull();
    expect(skipReason(answerOf(BULB_ANSWER))).toBe("type");
    const aes = plugAnswer({ mgt_encrypt_schm: { encrypt_type: "AES", http_port: 80 } });
    expect(skipReason(answerOf(aes))).toBe("protocol");
    expect(skipReason(answerOf(plugAnswer({ mgt_encrypt_schm: {} })))).toBe("protocol");
    expect(skipReason(answerOf(plugAnswer({ factory_default: true })))).toBe("factory");
    expect(toDiscovered(answerOf(BULB_ANSWER))).toBeNull();
  });

  it("macht aus einer Steckdose einen Fund mit Modell, Protokoll und Hostname", () => {
    const device = toDiscovered(answerOf(plugAnswer()), "tapo110--waschmaschine");
    expect(device).toEqual({
      type: "tapo-plug",
      name: "Tapo P110",
      host: "192.168.178.117",
      mac: "BC-07-1D-00-00-01",
      config: { host: "192.168.178.117" },
      details: { model: "P110", protocol: "KLAP", hostname: "tapo110--waschmaschine" },
    });
  });

  it("belegt Port nur abweichend von 80 und die E-Mail nur, wenn bekannt", () => {
    const tpap = plugAnswer({ mgt_encrypt_schm: { encrypt_type: "TPAP", http_port: 8080 } });
    const device = toDiscovered(answerOf(tpap), undefined, "user@example.com");
    expect(device?.config).toEqual({
      ...{ host: "192.168.178.117", port: 8080 },
      email: "user@example.com",
    });
    expect(device?.details).toEqual({ model: "P110", protocol: "TPAP" });
  });

  it("schneidet die Region im Modell ab", () => {
    expect(plainModel("P110(EU)")).toBe("P110");
    expect(plainModel("P100 (US)")).toBe("P100");
    expect(plainModel("P115")).toBe("P115");
    expect(plainModel("(EU)")).toBe("Tapo");
  });
});
