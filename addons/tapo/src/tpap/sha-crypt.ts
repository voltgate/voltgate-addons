// SHA-256-crypt (`$5$`) nach der Spezifikation von Ulrich Drepper, wie crypt(3); für die
// Passwort-Variante `password_shadow` 5 (Ausgabeformat wie `sha256_crypt` in `crypto.rs`)
import { createHash } from "node:crypto";

const ALPHABET = "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const DEFAULT_ROUNDS = 5000;
/** Bytes des Hashes, die crypt(3) gemeinsam kodiert, in seiner Reihenfolge */
const GROUPS = [
  [0, 10, 20],
  [21, 1, 11],
  [12, 22, 2],
  [3, 13, 23],
  [24, 4, 14],
  [15, 25, 5],
  [6, 16, 26],
  [27, 7, 17],
  [18, 28, 8],
  [9, 19, 29],
] as const;

function sha256(...parts: Buffer[]): Buffer {
  const hash = createHash("sha256");
  parts.forEach((part) => hash.update(part));
  return hash.digest();
}

/** `length` Bytes aus wiederholtem `block` */
function repeatTo(block: Buffer, length: number): Buffer {
  return Buffer.concat(Array.from({ length: Math.ceil(length / 32) }, () => block)).subarray(
    0,
    length,
  );
}

/** Schritte 1–12 der Spezifikation: Digest A */
function digestA(password: Buffer, salt: Buffer): Buffer {
  const b = sha256(password, salt, password);
  const parts = [password, salt, repeatTo(b, password.length)];
  for (let n = password.length; n > 0; n >>= 1) parts.push(n & 1 ? b : password);
  return sha256(...parts);
}

function rounds(a: Buffer, p: Buffer, s: Buffer, count: number): Buffer {
  let c = a;
  for (let i = 0; i < count; i++) {
    const parts = [i & 1 ? p : c];
    if (i % 3) parts.push(s);
    if (i % 7) parts.push(p);
    parts.push(i & 1 ? c : p);
    c = sha256(...parts);
  }
  return c;
}

function encode(hash: Buffer): string {
  let out = "";
  const push = (value: number, chars: number) => {
    for (let i = 0; i < chars; i++) out += ALPHABET[(value >> (6 * i)) & 0x3f];
  };
  for (const [a, b, c] of GROUPS)
    push(((hash[a] ?? 0) << 16) | ((hash[b] ?? 0) << 8) | (hash[c] ?? 0), 4);
  push(((hash[31] ?? 0) << 8) | (hash[30] ?? 0), 3);
  return out;
}

/** `$5$salt$hash`, mit `rounds=n$` nur, wenn `n` nicht 5000 ist; Salt höchstens 16 Zeichen */
export function sha256Crypt(password: string, saltText: string, count = DEFAULT_ROUNDS): string {
  const p = Buffer.from(password, "utf8");
  const salt = saltText.slice(0, 16);
  const s = Buffer.from(salt, "utf8");
  const a = digestA(p, s);
  const pBytes = repeatTo(sha256(...Array.from({ length: p.length }, () => p)), p.length);
  const sBytes = repeatTo(sha256(...Array.from({ length: 16 + (a[0] ?? 0) }, () => s)), s.length);
  const encoded = encode(rounds(a, pBytes, sBytes, count));
  const prefix = count === DEFAULT_ROUNDS ? "$5$" : `$5$rounds=${count}$`;
  return `${prefix}${salt}$${encoded}`;
}
