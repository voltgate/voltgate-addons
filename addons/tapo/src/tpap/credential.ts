// Was statt des Passworts in SPAKE2+ eingeht: hängt von `extra_crypt` aus `pake_register` ab.
// Portiert aus `credential` in `tpap_spake2p.rs` des tapo-Crates 0.13.0 (MIT), nur Steckdosen
import { isRecord, TapoTransportError } from "../errors.js";
import { hexDigest } from "./crypto.js";
import { sha256Crypt } from "./sha-crypt.js";

export function credentialOf(password: string, extraCrypt: unknown): string {
  if (!isRecord(extraCrypt)) {
    // Kameras nennen keine Variante; Steckdosen bisher immer
    throw unsupported("The device asks for no password transform (extra_crypt)");
  }
  const params = isRecord(extraCrypt.params) ? extraCrypt.params : {};
  if (extraCrypt.type !== "password_shadow") throw unsupported(transformText(extraCrypt));
  switch (params.passwd_id) {
    case 2:
      // Die App hasht nur so viele UTF-8-Bytes, wie das Passwort UTF-16-Einheiten hat; welches
      // Ergebnis ein Gerät mit Nicht-ASCII-Passwort kennt, ist unbekannt (wie im Crate)
      return hexDigest("sha1", password);
    case 4:
      return password;
    case 5:
      return shadow5(password, params, extraCrypt);
    default:
      throw unsupported(transformText(extraCrypt));
  }
}

function shadow5(password: string, params: Record<string, unknown>, extraCrypt: unknown): string {
  if (typeof params.passwd_salt !== "string") throw unsupported(transformText(extraCrypt));
  const rounds = typeof params.passwd_rounds === "number" ? params.passwd_rounds : undefined;
  return sha256Crypt(password, params.passwd_salt, rounds);
}

function transformText(extraCrypt: unknown): string {
  return `The device asks for a password transform that is not supported yet: ${JSON.stringify(extraCrypt)}`;
}

function unsupported(message: string): TapoTransportError {
  return new TapoTransportError("protocol", message);
}
