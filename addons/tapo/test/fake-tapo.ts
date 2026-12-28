// HTTP-Fake einer Tapo P110 für Tests: KLAP (handshake1/2, /app/request) oder TPAP (discover,
// pake_register, pake_share, /stok=…/ds). Im TPAP-Modus lehnt sie KLAP mit 403 ab. Die
// Verifier-Seite von SPAKE2+ ist hier unabhängig von src/tpap/spake2p.ts nach RFC 9383 geschrieben
import { p256 } from "@noble/curves/nist.js";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  pbkdf2Sync,
  randomBytes,
} from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  clientHash,
  decryptPayload,
  deriveKeys,
  encryptPayload,
  serverHash,
  userHash,
  type KlapKeys,
} from "../src/klap.js";

export interface FakeTapoOptions {
  protocol: "KLAP" | "TPAP";
  email?: string;
  password?: string;
  /** Leistung in mW, solange eingeschaltet */
  power?: number;
  /** `P100` misst nicht (`get_energy_usage` mit Fehler -1002); Standard `P110` */
  model?: "P100" | "P110";
}

export interface FakeTapoState {
  on: boolean;
  power: number;
  /** MAC in `get_device_info` (`null` = Feld fehlt) */
  mac: string | null;
  /** Mit `false` fehlt `current_power` in `get_energy_usage` (wie bei der P304M) */
  energyPower: boolean;
  /** Mit `false` kennt das Gerät `get_current_power` nicht (-1002); sonst Leistung in W */
  currentPower: boolean;
  /** Zusätzliche Felder in `get_device_info`, z. B. `{ overheated: true }` */
  info: Json;
  /** Anmeldungen und Methoden in Reihenfolge, z. B. `klap.handshake1`, `tpap.pake_share`, `get_device_info` */
  calls: string[];
  /** Mit `true` antwortet KLAP mit gültig verschlüsselten Binärdaten statt JSON */
  garbled: boolean;
  /** Mit `true` lehnt TPAP jede Anmeldung mit der Sperre -2101 ab */
  locked: boolean;
  /** Antworten Byte für Byte in diesem Abstand [ms]; 0 = sofort */
  trickleMs: number;
  /** Anmeldungen seit dem Start (`klap.handshake1` bzw. `tpap.pake_register`) */
  logins: number;
  /** Vergisst alle Sitzungen (wie nach einem Neustart des Geräts) */
  dropSessions(): void;
}

export interface FakeTapo {
  address: string;
  host: string;
  port: number;
  state: FakeTapoState;
  close(): Promise<void>;
}

type Json = Record<string, unknown>;
type Reply = [number, Buffer | Json, Record<string, string>?];

export async function startFakeTapo(options: FakeTapoOptions): Promise<FakeTapo> {
  const device = new FakeDevice(options);
  const server = createServer((req, res) => void handle(device, req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return { address: `127.0.0.1:${port}`, host: "127.0.0.1", port, state: device.state, close };
}

async function handle(device: FakeDevice, req: IncomingMessage, res: ServerResponse) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const [status, body, headers] = device.answer(req, Buffer.concat(chunks));
  const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  res.writeHead(status, headers ?? {});
  if (device.state.trickleMs > 0) await trickle(res, data, device.state.trickleMs);
  else res.end(data);
}

/** Sendet ein Byte je `ms`, bis der Client die Verbindung schließt */
async function trickle(res: ServerResponse, data: Buffer, ms: number): Promise<void> {
  for (const byte of data) {
    if (res.destroyed) return;
    res.write(Buffer.from([byte]));
    await new Promise((resolve) => setTimeout(resolve, ms));
  }
  res.end();
}

const sha256 = (...parts: Uint8Array[]) =>
  createHash("sha256").update(Buffer.concat(parts)).digest();
const hmac = (key: Uint8Array, data: Uint8Array) => createHmac("sha256", key).update(data).digest();
const hkdf = (ikm: Uint8Array, salt: string, info: string, length: number) =>
  Buffer.from(hkdfSync("sha256", ikm, salt, info, length));

class FakeDevice {
  readonly state: FakeTapoState;
  private readonly email: string;
  private readonly password: string;
  private klap: { local: Buffer; remote: Buffer; keys: KlapKeys; ready: boolean } | null = null;
  private pending: Verifier | null = null;
  private readonly tpapSessions = new Map<string, TpapDeviceSession>();

  constructor(private readonly options: FakeTapoOptions) {
    this.email = options.email ?? "user@example.com";
    this.password = options.password ?? "geheim";
    this.state = {
      on: false,
      power: options.power ?? 12_500,
      mac: "AA-BB-CC-DD-EE-FF",
      ...{ energyPower: true, currentPower: true },
      info: {},
      ...{ garbled: false, locked: false, trickleMs: 0, logins: 0 },
      calls: [],
      dropSessions: () => {
        this.klap = null;
        this.tpapSessions.clear();
      },
    };
  }

  answer(req: IncomingMessage, body: Buffer): Reply {
    const url = new URL(req.url ?? "/", "http://fake");
    if (url.pathname.startsWith("/app")) return this.klapAnswer(url, body, req.headers.cookie);
    if (this.options.protocol !== "TPAP") return [200, { error_code: -1 }];
    if (url.pathname === "/") return [200, this.tpapLogin(JSON.parse(body.toString()) as Json)];
    const match = /^\/stok=([^/]+)\/ds$/.exec(url.pathname);
    if (match?.[1]) return this.tpapRequest(match[1], body);
    return [404, {}];
  }

  /** Methoden der Steckdose (wie `get_device_info` einer P110) */
  private method(request: Json): Json {
    const method = String(request.method);
    this.state.calls.push(method);
    if (method === "get_device_info") {
      const nickname = Buffer.from("Steckdose Keller").toString("base64");
      const info = {
        device_on: this.state.on,
        model: this.options.model ?? "P110",
        nickname,
        fw_ver: "1.4.8 Build 260804 Rel.045837",
        ...(this.state.mac === null ? {} : { mac: this.state.mac }),
        ...this.state.info,
      };
      return { error_code: 0, result: info };
    }
    if (method === "set_device_info") {
      this.state.on = (request.params as Json).device_on === true;
      return { error_code: 0 };
    }
    const milliwatt = this.state.on ? this.state.power : 0;
    if (method === "get_energy_usage" && this.options.model !== "P100")
      return { error_code: 0, result: this.state.energyPower ? { current_power: milliwatt } : {} };
    if (method === "get_current_power" && this.options.model !== "P100" && this.state.currentPower)
      return { error_code: 0, result: { current_power: Math.round(milliwatt / 1000) } };
    return { error_code: -1002 };
  }

  private klapAnswer(url: URL, body: Buffer, cookie: string | undefined): Reply {
    const step = url.pathname.slice("/app/".length);
    this.state.calls.push(`klap.${step}`);
    if (this.options.protocol === "TPAP") return [403, Buffer.alloc(0)];
    const hash = userHash(this.email, this.password);
    if (step === "handshake1") {
      this.state.logins++;
      const remote = randomBytes(16);
      this.klap = { local: body, remote, keys: deriveKeys(body, remote, hash), ready: false };
      const reply = Buffer.concat([remote, serverHash(body, remote, hash)]);
      return [200, reply, { "set-cookie": "TP_SESSIONID=fake;TIMEOUT=86400" }];
    }
    const session = this.klap;
    if (!session || cookie !== "TP_SESSIONID=fake") return [403, Buffer.alloc(0)];
    if (step === "handshake2") {
      session.ready = body.equals(clientHash(session.local, session.remote, hash));
      return [session.ready ? 200 : 403, Buffer.alloc(0)];
    }
    if (!session.ready) return [403, Buffer.alloc(0)];
    const seq = Number(url.searchParams.get("seq"));
    const request = JSON.parse(decryptPayload(session.keys, seq, body).toString()) as Json;
    const response = this.state.garbled
      ? Buffer.from([0x5c, 0x8f, 0x1b, 0x00, 0x4a, 0xd2, 0x07, 0x54, 0x75])
      : Buffer.from(JSON.stringify(this.method(request)));
    return [200, encryptPayload(session.keys, seq, response)];
  }

  private tpapLogin(request: Json): Json {
    const params = request.params as Json;
    this.state.calls.push(`tpap.${String(params.sub_method)}`);
    if (params.sub_method === "pake_register") this.state.logins++;
    if (this.state.locked && params.sub_method !== "discover") return { error_code: -2101 };
    if (params.sub_method === "discover") {
      const tpap = { tls: 0, dac: 0, noc: 0, pake: [2], port: 80 };
      return { error_code: 0, result: { sub_method: "discover", mac: "AABBCCDDEEFF", tpap } };
    }
    if (params.sub_method === "pake_register") return this.register(params);
    if (params.sub_method === "pake_share") return this.share(params);
    return { error_code: -1 };
  }

  private register(params: Json): Json {
    if (params.passcode_type !== "userpw") return { error_code: -1 };
    // passwd_id 2: SHA-1 des Passworts (hex)
    const credential = createHash("sha1").update(this.password).digest("hex");
    const userRandom = Buffer.from(String(params.user_random), "base64");
    this.pending = new Verifier(credential, userRandom);
    return {
      error_code: 0,
      result: {
        ...this.pending.registration(),
        extra_crypt: { type: "password_shadow", params: { passwd_id: 2 } },
      },
    };
  }

  private share(params: Json): Json {
    const verifier = this.pending;
    this.pending = null;
    const proverShare = Buffer.from(String(params.user_share), "base64");
    const proverConfirm = Buffer.from(String(params.user_confirm), "base64");
    const result = verifier?.confirm(proverShare, proverConfirm);
    if (!result) return { error_code: -2203 };
    const token = randomBytes(8).toString("hex");
    const startSeq = randomBytes(4).readInt32BE(0);
    this.tpapSessions.set(token, new TpapDeviceSession(result.sharedKey, startSeq));
    return {
      error_code: 0,
      result: { dev_confirm: result.confirm.toString("base64"), stok: token, start_seq: startSeq },
    };
  }

  private tpapRequest(token: string, body: Buffer): Reply {
    const session = this.tpapSessions.get(token);
    // Ein Gerät, das die Sitzung nicht kennt, antwortet mit einem Fehlercode im Klartext
    if (!session) return [200, { error_code: -40401 }];
    const { seq, request } = session.decrypt(body);
    return [200, session.encrypt(seq, JSON.stringify(this.method(JSON.parse(request) as Json)))];
  }
}

const M = p256.Point.fromHex("02886e2f97ace46e55ba9dd7242579f2993b64e16ef3dcab95afd497333d8fa12f");
const N = p256.Point.fromHex("03d8bbd6c639c62937b04d997f38c3770719c629d7014d49a24b4f98baa1292b49");
const ORDER = p256.Point.Fn.ORDER;

const toScalar = (bytes: Uint8Array) => BigInt(`0x${Buffer.from(bytes).toString("hex")}`) % ORDER;
const scalarBytes = (value: bigint) => Buffer.from(value.toString(16).padStart(64, "0"), "hex");

/** Verifier von SPAKE2+ (RFC 9383): kennt nur `w0` und `L = w1·G` */
class Verifier {
  private readonly salt = randomBytes(16);
  private readonly deviceRandom = randomBytes(32);
  private readonly iterations = 1000;
  private readonly w0: bigint;
  private readonly l: InstanceType<typeof p256.Point>;
  private readonly y = toScalar(randomBytes(48)) || 1n;
  private readonly share: Uint8Array;
  private readonly context: Buffer;

  constructor(credential: string, userRandom: Buffer) {
    const key = pbkdf2Sync(credential, this.salt, this.iterations, 80, "sha256");
    this.w0 = toScalar(key.subarray(0, 40));
    this.l = p256.Point.BASE.multiply(toScalar(key.subarray(40)));
    this.share = p256.Point.BASE.multiply(this.y).add(N.multiply(this.w0)).toBytes(false);
    this.context = sha256(Buffer.from("PAKE V1"), userRandom, this.deviceRandom);
  }

  registration(): Json {
    return {
      dev_random: this.deviceRandom.toString("base64"),
      dev_salt: this.salt.toString("base64"),
      dev_share: Buffer.from(this.share).toString("base64"),
      cipher_suites: 1,
      iterations: this.iterations,
      encryption: "aes_128_ccm",
    };
  }

  confirm(
    proverShare: Buffer,
    proverConfirm: Buffer,
  ): { confirm: Buffer; sharedKey: Buffer } | null {
    const unmasked = p256.Point.fromBytes(proverShare).subtract(M.multiply(this.w0));
    const z = unmasked.multiply(this.y).toBytes(false);
    const v = this.l.multiply(this.y).toBytes(false);
    const items: Uint8Array[] = [this.context, new Uint8Array(), new Uint8Array()];
    items.push(M.toBytes(false), N.toBytes(false), proverShare, this.share, z, v);
    items.push(scalarBytes(this.w0));
    const transcript = Buffer.concat(
      items.flatMap((item) => {
        const length = Buffer.alloc(8);
        length.writeBigUInt64LE(BigInt(item.length));
        return [length, Buffer.from(item)];
      }),
    );
    const mainKey = sha256(transcript);
    const keys = Buffer.from(hkdfSync("sha256", mainKey, Buffer.alloc(0), "ConfirmationKeys", 64));
    if (!hmac(keys.subarray(0, 32), this.share).equals(proverConfirm)) return null;
    const sharedKey = Buffer.from(hkdfSync("sha256", mainKey, Buffer.alloc(0), "SharedKey", 32));
    return { confirm: hmac(keys.subarray(32), proverShare), sharedKey };
  }
}

/** Sitzung auf Geräteseite: verlangt die Sequenznummern lückenlos ab `start_seq` */
class TpapDeviceSession {
  private readonly key: Buffer;
  private readonly nonceBase: Buffer;

  constructor(
    sharedKey: Buffer,
    private nextSeq: number,
  ) {
    this.key = hkdf(sharedKey, "tp-kdf-salt-aes128-key", "tp-kdf-info-aes128-key", 16);
    this.nonceBase = hkdf(sharedKey, "tp-kdf-salt-aes128-iv", "tp-kdf-info-aes128-iv", 12);
  }

  decrypt(body: Buffer): { seq: number; request: string } {
    const seq = body.readInt32BE(0);
    if (seq !== this.nextSeq)
      throw new Error(`Fake Tapo: sequence ${seq}, expected ${this.nextSeq}`);
    this.nextSeq = (seq + 1) | 0;
    const decipher = createDecipheriv("aes-128-ccm", this.key, this.nonce(seq), {
      authTagLength: 16,
    });
    decipher.setAuthTag(body.subarray(body.length - 16));
    const plain = Buffer.concat([
      decipher.update(body.subarray(4, body.length - 16)),
      decipher.final(),
    ]);
    return { seq, request: plain.toString() };
  }

  encrypt(seq: number, text: string): Buffer {
    const cipher = createCipheriv("aes-128-ccm", this.key, this.nonce(seq), { authTagLength: 16 });
    const encrypted = Buffer.concat([cipher.update(text), cipher.final()]);
    const prefix = Buffer.alloc(4);
    prefix.writeInt32BE(seq);
    return Buffer.concat([prefix, encrypted, cipher.getAuthTag()]);
  }

  private nonce(seq: number): Buffer {
    const nonce = Buffer.alloc(12);
    this.nonceBase.copy(nonce, 0, 0, 8);
    nonce.writeInt32BE(seq, 8);
    return nonce;
  }
}
