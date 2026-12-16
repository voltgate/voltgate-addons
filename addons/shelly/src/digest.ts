// HTTP-Digest-Auth nach RFC 7616 (SHA-256, MD5) für Shelly Gen2+: Benutzer `admin`, Realm = Geräte-ID
import { createHash, randomBytes } from "node:crypto";

export interface DigestChallenge {
  realm: string;
  nonce: string;
  qop?: string;
  algorithm: string;
  opaque?: string;
}

export interface DigestInput {
  method: string;
  uri: string;
  user: string;
  password: string;
  challenge: DigestChallenge;
  /** Nur für Tests fest vorgebbar */
  cnonce?: string;
  nc?: number;
}

const PARAM = /(\w+)=(?:"([^"]*)"|([^,\s]*))/g;

/** Liest `WWW-Authenticate: Digest realm="…", nonce="…", …`; `null` bei anderen Verfahren */
export function parseChallenge(header: string | null): DigestChallenge | null {
  if (!header || !/^Digest\s/i.test(header)) return null;
  const params = new Map<string, string>();
  for (const match of header.slice(7).matchAll(PARAM)) {
    params.set((match[1] ?? "").toLowerCase(), match[2] ?? match[3] ?? "");
  }
  const realm = params.get("realm");
  const nonce = params.get("nonce");
  if (realm === undefined || nonce === undefined) return null;
  const algorithm = params.get("algorithm") ?? "MD5";
  return { realm, nonce, algorithm, qop: params.get("qop"), opaque: params.get("opaque") };
}

function hash(algorithm: string, text: string): string {
  const name = algorithm.toUpperCase().startsWith("SHA-256") ? "sha256" : "md5";
  return createHash(name).update(text, "utf8").digest("hex");
}

/** Antwort `response` nach RFC 7616 Abschnitt 3.4.1 (qop `auth` oder ohne qop) */
export function digestResponse(input: DigestInput, cnonce: string, nc: string): string {
  const { challenge, method, uri, user, password } = input;
  const ha1 = hash(challenge.algorithm, `${user}:${challenge.realm}:${password}`);
  const ha2 = hash(challenge.algorithm, `${method}:${uri}`);
  if (!challenge.qop) return hash(challenge.algorithm, `${ha1}:${challenge.nonce}:${ha2}`);
  return hash(challenge.algorithm, `${ha1}:${challenge.nonce}:${nc}:${cnonce}:auth:${ha2}`);
}

/** Wert des Headers `Authorization` */
export function digestHeader(input: DigestInput): string {
  const cnonce = input.cnonce ?? randomBytes(8).toString("hex");
  const nc = (input.nc ?? 1).toString(16).padStart(8, "0");
  const { challenge } = input;
  const parts = [
    `username="${input.user}"`,
    `realm="${challenge.realm}"`,
    `nonce="${challenge.nonce}"`,
    `uri="${input.uri}"`,
    `algorithm=${challenge.algorithm}`,
    `response="${digestResponse(input, cnonce, nc)}"`,
  ];
  if (challenge.qop) parts.push("qop=auth", `nc=${nc}`, `cnonce="${cnonce}"`);
  if (challenge.opaque !== undefined) parts.push(`opaque="${challenge.opaque}"`);
  return `Digest ${parts.join(", ")}`;
}
