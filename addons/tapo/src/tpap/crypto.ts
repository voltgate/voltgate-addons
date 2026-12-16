// Hash- und Ableitungsfunktionen für TPAP (aus `crypto.rs` des tapo-Crates, mit node:crypto)
import { createHash, createHmac, hkdfSync, pbkdf2Sync, timingSafeEqual } from "node:crypto";

export function sha256(data: Uint8Array): Buffer {
  return createHash("sha256").update(data).digest();
}

export function hexDigest(algorithm: "md5" | "sha1", data: string): string {
  return createHash(algorithm).update(data, "utf8").digest("hex");
}

export function hmacSha256(key: Uint8Array, data: Uint8Array): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

/** Vergleicht das HMAC von `data` mit `tag` in konstanter Zeit */
export function hmacSha256Verify(key: Uint8Array, data: Uint8Array, tag: Uint8Array): boolean {
  const expected = hmacSha256(key, data);
  return tag.length === expected.length && timingSafeEqual(expected, tag);
}

/** HKDF-SHA256 nach RFC 5869 */
export function hkdfSha256(
  ikm: Uint8Array,
  salt: string | Uint8Array,
  info: string,
  length: number,
) {
  return Buffer.from(hkdfSync("sha256", ikm, salt, info, length));
}

/** PBKDF2-HMAC-SHA256 nach RFC 8018 */
export function pbkdf2Sha256(
  password: string,
  salt: Uint8Array,
  iterations: number,
  length: number,
) {
  return pbkdf2Sync(Buffer.from(password, "utf8"), salt, iterations, length, "sha256");
}
