// Prover-Seite von SPAKE2+ (RFC 9383) auf P-256 mit SHA-256, HKDF-SHA256 und HMAC-SHA256, wie
// sie die TPAP-Anmeldung verwendet. Portiert aus `tpap_spake2p.rs` des tapo-Crates 0.13.0 (MIT)
import { p256 } from "@noble/curves/nist.js";
import { randomBytes } from "node:crypto";
import { TapoTransportError } from "../errors.js";
import { hkdfSha256, hmacSha256, hmacSha256Verify, pbkdf2Sha256, sha256 } from "./crypto.js";

type Point = InstanceType<typeof p256.Point>;

/** Die Punkte `M` und `N` von RFC 9383 für P-256 (komprimiert) */
const M = p256.Point.fromHex("02886e2f97ace46e55ba9dd7242579f2993b64e16ef3dcab95afd497333d8fa12f");
const N = p256.Point.fromHex("03d8bbd6c639c62937b04d997f38c3770719c629d7014d49a24b4f98baa1292b49");
const ORDER = p256.Point.Fn.ORDER;

/** Ergebnis des Provers, nachdem er den Anteil des Verifiers kennt */
export interface Proof {
  /** Anteil `X` des Provers (unkomprimiert) */
  share: Uint8Array;
  /** Beweist dem Verifier, dass der Prover das Passwort kennt */
  confirm: Buffer;
  /** Gemeinsames Geheimnis für die Sitzungsschlüssel */
  sharedKey: Buffer;
  verifierConfirmKey: Buffer;
}

/** Beweist der Verifier mit `confirm`, dass er das Passwort ebenfalls kennt? */
export function verifyConfirm(proof: Proof, confirm: Uint8Array): boolean {
  return hmacSha256Verify(proof.verifierConfirmKey, proof.share, confirm);
}

/** Big-Endian-Bytes (höchstens 64) modulo der Gruppenordnung */
export function scalarFromWide(bytes: Uint8Array): bigint {
  const hex = Buffer.from(bytes).toString("hex");
  return hex === "" ? 0n : BigInt(`0x${hex}`) % ORDER;
}

/** `w0` und `w1`: die beiden Hälften der PBKDF2-Ausgabe (je 40 Byte) modulo der Ordnung */
export function deriveW0W1(credential: string, salt: Uint8Array, iterations: number) {
  const key = pbkdf2Sha256(credential, salt, iterations, 80);
  return { w0: scalarFromWide(key.subarray(0, 40)), w1: scalarFromWide(key.subarray(40)) };
}

export interface ProveInput {
  credential: string;
  salt: Uint8Array;
  iterations: number;
  userRandom: Uint8Array;
  deviceRandom: Uint8Array;
  deviceShare: Uint8Array;
}

/** Prover mit zufälligem `x`; Kontext = SHA-256("PAKE V1" ‖ userRandom ‖ deviceRandom) */
export function prove(input: ProveInput): Proof {
  const { w0, w1 } = deriveW0W1(input.credential, input.salt, input.iterations);
  const x = randomScalar();
  const context = sha256(
    Buffer.concat([Buffer.from("PAKE V1"), input.userRandom, input.deviceRandom]),
  );
  return proveWith({ w0, w1, x, context, deviceShare: input.deviceShare });
}

function randomScalar(): bigint {
  for (;;) {
    const x = scalarFromWide(randomBytes(48));
    if (x !== 0n) return x;
  }
}

export interface ProveWithInput {
  w0: bigint;
  w1: bigint;
  x: bigint;
  context: Uint8Array;
  deviceShare: Uint8Array;
  /** Tapo verwendet keine Identitäten (leer) */
  proverIdentity?: Uint8Array;
  verifierIdentity?: Uint8Array;
}

/** Kern von SPAKE2+ (RFC 9383 Abschnitt 3.3 und 3.4) mit festem `x` (Testvektoren) */
export function proveWith(input: ProveWithInput): Proof {
  const share = p256.Point.BASE.multiply(input.x).add(M.multiply(input.w0));
  const verifierShare = pointOf(input.deviceShare);
  const unmasked = verifierShare.subtract(N.multiply(input.w0));
  if (unmasked.equals(p256.Point.ZERO)) throw notSecret();
  const z = unmasked.multiply(input.x);
  const v = unmasked.multiply(input.w1);
  const shareBytes = share.toBytes(false);
  const transcript = lengthPrefixed([
    ...[
      input.context,
      input.proverIdentity ?? new Uint8Array(),
      input.verifierIdentity ?? new Uint8Array(),
    ],
    ...[M.toBytes(false), N.toBytes(false), shareBytes, verifierShare.toBytes(false)],
    ...[z.toBytes(false), v.toBytes(false), scalarBytes(input.w0)],
  ]);
  return keysOf(sha256(transcript), shareBytes, verifierShare.toBytes(false));
}

function keysOf(mainKey: Buffer, share: Uint8Array, verifierShare: Uint8Array): Proof {
  const confirmKeys = hkdfSha256(mainKey, new Uint8Array(), "ConfirmationKeys", 64);
  const proverConfirmKey = confirmKeys.subarray(0, 32);
  return {
    share,
    confirm: hmacSha256(proverConfirmKey, verifierShare),
    sharedKey: hkdfSha256(mainKey, new Uint8Array(), "SharedKey", 32),
    verifierConfirmKey: confirmKeys.subarray(32),
  };
}

/** Punkt aus SEC1-Bytes; weder Identität noch außerhalb der Kurve */
function pointOf(bytes: Uint8Array): Point {
  try {
    const point = p256.Point.fromBytes(bytes);
    point.assertValidity();
    return point;
  } catch (err) {
    const message = "The device's share (dev_share) is not a point on the P-256 curve";
    throw new TapoTransportError("protocol", message, { cause: err });
  }
}

function notSecret(): TapoTransportError {
  return new TapoTransportError("protocol", "The device's share leads to a key that is not secret");
}

/** Je Eintrag 8 Byte Länge (Little Endian), dann der Eintrag */
function lengthPrefixed(items: Uint8Array[]): Buffer {
  return Buffer.concat(
    items.flatMap((item) => {
      const length = Buffer.alloc(8);
      length.writeBigUInt64LE(BigInt(item.length));
      return [length, item];
    }),
  );
}

/** Immer 32 Byte (Big Endian), auch wenn `w0` klein ist */
function scalarBytes(value: bigint): Buffer {
  return Buffer.from(value.toString(16).padStart(64, "0"), "hex");
}
