// TDP (TP-Link Discovery Protocol, UDP 20002): Anfrage wie die Tapo-App bauen, Antworten lesen und in
// Funde umsetzen. Reine Funktionen. Header nach python-kasa `kasa/discover.py` (_AesDiscoveryQuery):
// 16 Byte big-endian `version msgType opCode len flags pad serial crc`, CRC32 über das ganze Paket mit
// `0x5A6B7C8D` als Platzhalter an der Stelle der CRC.
import type { DiscoveredDevice } from "@voltgate/sdk/worker";
import { isIPv4 } from "node:net";
import { crc32 } from "node:zlib";
import { modelName } from "./devices.js";
import { isRecord } from "./errors.js";

export const TDP_HEADER_BYTES = 16;
const TDP_VERSION = 2;
const OP_PROBE = 1;
const CRC_PLACEHOLDER = 0x5a6b7c8d;
/** Flags der Anfrage mit RSA-Schlüssel (wie die Tapo-App) */
const PROBE_FLAGS = 0x11;
const MAX_MODEL = 40;
const MAX_MAC = 32;
const PLUG_TYPE = "SMART.TAPOPLUG";
/** Was `tapo-plug` kann; ältere Firmware mit `AES` nicht */
const SUPPORTED_PROTOCOLS = new Set(["KLAP", "TPAP"]);

/** Für die Discovery nötige Felder einer Antwort */
export interface TdpAnswer {
  deviceType: string;
  model: string;
  ip: string;
  mac?: string;
  factoryDefault?: boolean;
  encryptType?: string;
  httpPort?: number;
}

/** Warum eine Antwort kein Fund ist (fürs Debug-Log) */
export type SkipReason = "type" | "protocol" | "factory";

export function buildPacket(body: Buffer, flags: number, serial: Buffer): Buffer {
  const header = Buffer.alloc(TDP_HEADER_BYTES);
  header.writeUInt8(TDP_VERSION, 0);
  header.writeUInt16BE(OP_PROBE, 2);
  header.writeUInt16BE(body.length, 4);
  header.writeUInt8(flags, 6);
  serial.copy(header, 8, 0, 4);
  header.writeUInt32BE(CRC_PLACEHOLDER, 12);
  const packet = Buffer.concat([header, body]);
  packet.writeUInt32BE(crc32(packet), 12);
  return packet;
}

/** Anfrage mit öffentlichem Schlüssel (SPKI-PEM); `serial` sind 4 zufällige Bytes */
export function buildProbe(publicKeyPem: string, serial: Buffer): Buffer {
  const body = Buffer.from(JSON.stringify({ params: { rsa_key: publicKeyPem } }), "utf8");
  return buildPacket(body, PROBE_FLAGS, serial);
}

/** Antwort eines Geräts; `null` bei kaputtem Paket, Fehlercode oder fehlenden Pflichtfeldern */
export function parseAnswer(packet: Buffer): TdpAnswer | null {
  const json = jsonOf(packet);
  if (!isRecord(json) || json.error_code !== 0 || !isRecord(json.result)) return null;
  const result = json.result;
  const [deviceType, model, ip] = [result.device_type, result.device_model, result.ip];
  if (typeof deviceType !== "string" || typeof model !== "string") return null;
  if (typeof ip !== "string" || !isIPv4(ip)) return null;
  return { deviceType, model, ip, ...optionalFields(result) };
}

function jsonOf(packet: Buffer): unknown {
  if (packet.length <= TDP_HEADER_BYTES) return null;
  try {
    return JSON.parse(packet.subarray(TDP_HEADER_BYTES).toString("utf8"));
  } catch {
    // Kaputte Antworten sind kein Fehler der Suche: das Gerät wird übersprungen
    return null;
  }
}

function optionalFields(result: Record<string, unknown>): Partial<TdpAnswer> {
  const scheme = isRecord(result.mgt_encrypt_schm) ? result.mgt_encrypt_schm : {};
  const { mac, factory_default: factoryDefault } = result;
  const { encrypt_type: encryptType, http_port: httpPort } = scheme;
  return {
    ...(typeof mac === "string" ? { mac: mac.slice(0, MAX_MAC) } : {}),
    ...(typeof factoryDefault === "boolean" ? { factoryDefault } : {}),
    ...(typeof encryptType === "string" ? { encryptType } : {}),
    ...(isPort(httpPort) ? { httpPort } : {}),
  };
}

function isPort(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value < 65536;
}

/** Nur Steckdosen mit KLAP oder TPAP, nicht im Werkszustand (`null`: ein Fund) */
export function skipReason(answer: TdpAnswer): SkipReason | null {
  if (answer.deviceType !== PLUG_TYPE) return "type";
  if (!SUPPORTED_PROTOCOLS.has(answer.encryptType ?? "")) return "protocol";
  if (answer.factoryDefault === true) return "factory";
  return null;
}

/** Fund für die Inbox; `hostname` aus Reverse-DNS, `email` des zuletzt angemeldeten Kontos */
export function toDiscovered(
  answer: TdpAnswer,
  hostname?: string,
  email?: string,
): DiscoveredDevice | null {
  if (skipReason(answer) !== null) return null;
  const model = plainModel(answer.model);
  const port = answer.httpPort !== undefined && answer.httpPort !== 80 ? answer.httpPort : null;
  return {
    type: "tapo-plug",
    name: modelName(model),
    host: answer.ip,
    ...(answer.mac ? { mac: answer.mac } : {}),
    config: { host: answer.ip, ...(port ? { port } : {}), ...(email ? { email } : {}) },
    details: {
      ...{ model, protocol: answer.encryptType ?? "" },
      ...(hostname ? { hostname } : {}),
    },
  };
}

/** `P110(EU)` → `P110` */
export function plainModel(model: string): string {
  return model.replace(/\s*\([^)]*\)\s*$/, "").slice(0, MAX_MODEL) || "Tapo";
}
