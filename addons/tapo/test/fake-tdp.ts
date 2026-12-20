// UDP-Fake für den TDP-Probe (Port 20002 im Betrieb, hier 127.0.0.1:0): prüft CRC und Body jeder
// Anfrage und antwortet mit den eingestellten Antworten, je Anfrage alle (wie mehrere Geräte im Netz)
import { createSocket } from "node:dgram";
import { crc32 } from "node:zlib";
import { buildPacket, TDP_HEADER_BYTES } from "../src/tdp.js";

/** `result` einer Antwort oder rohe Bytes (kaputte Antwort) */
export type FakeAnswer = Record<string, unknown> | Buffer;

export interface FakeTdpCall {
  crcOk: boolean;
  /** Öffentlicher Schlüssel aus `params.rsa_key` */
  rsaKey: string | null;
  flags: number;
}

export interface FakeTdp {
  port: number;
  calls: FakeTdpCall[];
  /** Gesendete Antworten (nach dem Rückruf von `send`) */
  replies: number;
  answers: FakeAnswer[];
  close(): Promise<void>;
}

/** Antwort einer P110 im Heimnetz (gemessen am 2026-12-19, Ids gekürzt) */
export function plugAnswer(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...{ device_id: "80221E7C", owner: "C1A2", device_type: "SMART.TAPOPLUG" },
    ...{ device_model: "P110(EU)", ip: "192.168.178.117", mac: "BC-07-1D-00-00-01" },
    ...{ is_support_iot_cloud: true, obd_src: "tplink", factory_default: false },
    mgt_encrypt_schm: { is_support_https: false, encrypt_type: "KLAP", http_port: 80, lv: 2 },
    ...{ protocol_version: 1, tpap_preferred: false },
    ...overrides,
  };
}

/** Lampe L900: antwortet, ist aber keine Steckdose */
export const BULB_ANSWER = plugAnswer({
  ...{ device_type: "SMART.TAPOBULB", device_model: "L900-5(EU)", ip: "192.168.178.40" },
});

export async function startFakeTdp(answers: FakeAnswer[] = []): Promise<FakeTdp> {
  const socket = createSocket("udp4");
  const fake: FakeTdp = { port: 0, calls: [], replies: 0, answers, close: async () => {} };
  socket.on("message", (packet, from) => {
    fake.calls.push(inspect(packet));
    for (const answer of fake.answers) {
      socket.send(encode(answer), from.port, from.address, () => fake.replies++);
    }
  });
  await new Promise<void>((resolve) => socket.bind(0, "127.0.0.1", resolve));
  fake.port = socket.address().port;
  fake.close = () => new Promise<void>((resolve) => socket.close(() => resolve()));
  return fake;
}

function inspect(packet: Buffer): FakeTdpCall {
  const copy = Buffer.from(packet);
  copy.writeUInt32BE(0x5a6b7c8d, 12);
  const crcOk = crc32(copy) === packet.readUInt32BE(12);
  const body = JSON.parse(packet.subarray(TDP_HEADER_BYTES).toString("utf8")) as {
    params?: { rsa_key?: string };
  };
  return { crcOk, rsaKey: body.params?.rsa_key ?? null, flags: packet.readUInt8(6) };
}

function encode(answer: FakeAnswer): Buffer {
  const body = Buffer.isBuffer(answer)
    ? answer
    : Buffer.from(JSON.stringify({ error_code: 0, result: answer }));
  return buildPacket(body, 0, Buffer.alloc(4));
}
