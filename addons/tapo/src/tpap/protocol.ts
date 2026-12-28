// TPAP-Anmeldung (SPAKE2+) und Sitzung (AES-128-CCM) über HTTP. Portiert aus
// `tpap_protocol.rs` des tapo-Crates 0.13.0 (MIT); nur Steckdosen, ohne TLS und Setup-Modus
import { randomBytes } from "node:crypto";
import { errorMessage, isRecord, TapoTransportError } from "../errors.js";
import { post } from "../klap.js";
import type { SessionOptions, TapoSession } from "../session.js";
import { TpapCipher } from "./cipher.js";
import { credentialOf } from "./credential.js";
import { hexDigest } from "./crypto.js";
import { prove, verifyConfirm, type Proof } from "./spake2p.js";

/** Wie das Gerät im TPAP-Modus angemeldet werden will (`tpap` aus `discover`) */
export interface TpapInfo {
  /** 0: HTTP, 1: TLS ohne Prüfung, 2: TLS mit Prüfung */
  tls: number;
  port: number;
  /** Passcode-Typen: 0 Standard-Passcode (Setup), 2 Konto-Passwort */
  pake: number[];
}

const CIPHER_SUITE = 1;
const ENCRYPTION = "aes_128_ccm";
/** Schützt vor einem Gerät, das den Client endlos rechnen lässt */
const MAX_ITERATIONS = 100_000;
/** Zu viele Fehlversuche: das Gerät ist eine Weile gesperrt */
const LOCKED = -2101;

type Json = Record<string, unknown>;

/** Fragt, ob das Gerät TPAP spricht; `null` heißt: nein (KLAP) */
export async function tpapDiscover(opts: SessionOptions): Promise<TpapInfo | null> {
  const body = { method: "login", params: { sub_method: "discover" } };
  const res = await post(opts, "/", Buffer.from(JSON.stringify(body)), {
    contentType: "application/json",
  });
  if (res.status !== 200) return null;
  const parsed = parseJson(res.body);
  if (!parsed || typeof parsed.error_code !== "number") return null;
  if (parsed.error_code === LOCKED) throw locked();
  const tpap = isRecord(parsed.result) ? parsed.result.tpap : undefined;
  if (parsed.error_code !== 0 || !isRecord(tpap)) return null;
  return infoOf(tpap);
}

function infoOf(tpap: Json): TpapInfo {
  const pake = Array.isArray(tpap.pake) ? tpap.pake.filter((p) => typeof p === "number") : [];
  if (typeof tpap.port !== "number") throw new TapoTransportError("protocol", "TPAP without port");
  return { tls: typeof tpap.tls === "number" ? tpap.tls : 0, port: tpap.port, pake };
}

/** Adresse für TPAP: ein ausdrücklich angegebener Port gilt, sonst der angekündigte */
export function tpapAddress(address: string, info: TpapInfo): string {
  if (info.tls !== 0)
    throw new TapoTransportError("protocol", `TPAP over TLS (tls ${info.tls}) is not supported`);
  return /:\d+$/.test(address) ? address : `${address}:${info.port}`;
}

export class TpapSession implements TapoSession {
  readonly protocol = "TPAP";
  readonly expired = false;

  private constructor(
    private readonly opts: SessionOptions,
    private readonly path: string,
    private readonly cipher: TpapCipher,
  ) {}

  /** `pake_register` und `pake_share` mit dem Konto-Passwort (Benutzer `admin`) */
  static async open(base: SessionOptions, info: TpapInfo): Promise<TpapSession> {
    if (!info.pake.includes(2) || info.pake.includes(0)) {
      const message = `TPAP passcode types ${JSON.stringify(info.pake)} are not supported`;
      throw new TapoTransportError("protocol", message);
    }
    const opts = { ...base, address: tpapAddress(base.address, info) };
    const userRandom = randomBytes(32);
    const registration = await register(opts, userRandom);
    const proof = prove({
      ...registration,
      credential: credentialOf(opts.password, registration.extraCrypt),
      userRandom,
    });
    const shared = await share(opts, proof);
    return new TpapSession(
      opts,
      `/stok=${shared.token}/ds`,
      new TpapCipher(proof.sharedKey, shared.startSeq),
    );
  }

  async request(payload: unknown): Promise<Record<string, unknown>> {
    const { body, seq } = this.cipher.encrypt(JSON.stringify(payload));
    const res = await post(this.opts, this.path, body);
    if (res.status === 401 || res.status === 403)
      throw new TapoTransportError("forbidden", `Session rejected (HTTP ${res.status})`);
    if (res.status !== 200) throw new TapoTransportError("protocol", `Request: HTTP ${res.status}`);
    return this.decode(seq, res.body);
  }

  /** Erst entschlüsseln: ein Chiffrat kann mit `{` beginnen. Klartext mit Fehlercode = Sitzung weg */
  private decode(seq: number, body: Buffer): Record<string, unknown> {
    let text: string;
    try {
      text = this.cipher.decrypt(seq, body);
    } catch (err) {
      const plain = parseJson(body);
      if (plain && typeof plain.error_code === "number" && plain.error_code !== 0)
        throw new TapoTransportError("forbidden", `Session invalid (error ${plain.error_code})`);
      throw new TapoTransportError("protocol", `Response not readable: ${errorMessage(err)}`, {
        cause: err,
      });
    }
    const parsed = parseJson(Buffer.from(text));
    if (!parsed) throw new TapoTransportError("protocol", "Response is not a JSON object");
    return parsed;
  }
}

interface Registration {
  salt: Buffer;
  iterations: number;
  deviceRandom: Buffer;
  deviceShare: Buffer;
  extraCrypt: unknown;
}

async function register(opts: SessionOptions, userRandom: Buffer): Promise<Registration> {
  const result = await login(opts, "pake_register", {
    username: hexDigest("md5", "admin"),
    user_random: userRandom.toString("base64"),
    cipher_suites: [CIPHER_SUITE],
    encryption: [ENCRYPTION],
    passcode_type: "userpw",
  });
  return registrationOf(result);
}

/** Prüft die Wahl des Geräts wie `RegisterResult::validate` im Crate */
export function registrationOf(result: Json): Registration {
  if (result.cipher_suites !== CIPHER_SUITE)
    throw invalid(`cipher suite ${String(result.cipher_suites)}`);
  if (result.encryption !== ENCRYPTION) throw invalid(`encryption ${String(result.encryption)}`);
  const iterations = result.iterations;
  if (
    typeof iterations !== "number" ||
    !Number.isInteger(iterations) ||
    iterations < 1 ||
    iterations > MAX_ITERATIONS
  )
    throw invalid(`${String(iterations)} PBKDF2 iterations`);
  const deviceRandom = base64(result.dev_random, "dev_random");
  if (deviceRandom.length !== 32) throw invalid(`dev_random of ${deviceRandom.length} bytes`);
  return {
    ...{ salt: base64(result.dev_salt, "dev_salt"), iterations, deviceRandom },
    ...{ deviceShare: base64(result.dev_share, "dev_share"), extraCrypt: result.extra_crypt },
  };
}

async function share(
  opts: SessionOptions,
  proof: Proof,
): Promise<{ token: string; startSeq: number }> {
  const result = await login(opts, "pake_share", {
    user_share: Buffer.from(proof.share).toString("base64"),
    user_confirm: proof.confirm.toString("base64"),
  });
  if (!verifyConfirm(proof, base64(result.dev_confirm, "dev_confirm")))
    throw new TapoTransportError("auth", "pake_share: device confirmation does not match");
  if (typeof result.stok !== "string" || typeof result.start_seq !== "number")
    throw invalid("pake_share without stok or start_seq");
  return { token: result.stok, startSeq: result.start_seq };
}

/** Anmeldeschritt; ein Fehlercode bei `pake_share` heißt: Passwort falsch */
async function login(opts: SessionOptions, subMethod: string, params: Json): Promise<Json> {
  const body = Buffer.from(
    JSON.stringify({ method: "login", params: { sub_method: subMethod, ...params } }),
  );
  const res = await post(opts, "/", body, { contentType: "application/json" });
  if (res.status !== 200)
    throw new TapoTransportError("protocol", `${subMethod}: HTTP ${res.status}`);
  const parsed = parseJson(res.body);
  const code = parsed?.error_code;
  if (code === LOCKED) throw locked();
  if (code !== 0) {
    const kind = subMethod === "pake_share" ? "auth" : "protocol";
    throw new TapoTransportError(kind, `${subMethod}: error ${String(code)} (password?)`);
  }
  if (!parsed || !isRecord(parsed.result)) throw invalid(`${subMethod} without result`);
  return parsed.result;
}

function parseJson(body: Buffer): Json | null {
  try {
    const parsed: unknown = JSON.parse(body.toString("utf8"));
    return isRecord(parsed) ? parsed : null;
  } catch {
    // Kein JSON: der Aufrufer behandelt das als fehlende bzw. unlesbare Antwort
    return null;
  }
}

function base64(value: unknown, field: string): Buffer {
  if (typeof value !== "string") throw invalid(`${field} missing`);
  return Buffer.from(value, "base64");
}

function invalid(what: string): TapoTransportError {
  return new TapoTransportError("protocol", `TPAP: unsupported or invalid ${what}`);
}

function locked(): TapoTransportError {
  return new TapoTransportError(
    "auth",
    "Device locked after too many failed logins, try again later",
    { locked: true },
  );
}
