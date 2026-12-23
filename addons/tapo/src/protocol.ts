// Wahl des Protokolls: zuerst das zuletzt erkannte; sonst KLAP `handshake1`. Antwortet das Gerät
// mit 403, fragt `discover`, ob es TPAP spricht (ein Gerät im TPAP-Modus lehnt KLAP so ab). Nie
// E-Mail, Passwort, Cookie, Seeds oder Schlüssel loggen
import type { Logger } from "@voltgate/sdk/worker";
import { TapoTransportError } from "./errors.js";
import { KlapSession } from "./klap.js";
import type { ProtocolName, SessionOptions, TapoSession } from "./session.js";
import { tpapDiscover, TpapSession } from "./tpap/protocol.js";

/** Warum ein Protokoll gewählt wurde: gespeichert, KLAP ohne Vorwissen, TPAP nach 403 bei KLAP */
type OpenReason = "stored" | "klap" | "tpap-after-403";

export async function openSession(
  opts: SessionOptions,
  preferred?: ProtocolName,
  logger?: Logger,
): Promise<TapoSession> {
  const { session, reason } = await chooseSession(opts, preferred);
  logger?.debug("tapo session opened", { protocol: session.protocol, reason });
  return session;
}

async function chooseSession(
  opts: SessionOptions,
  preferred?: ProtocolName,
): Promise<{ session: TapoSession; reason: OpenReason }> {
  if (preferred === "TPAP") {
    const info = await tpapDiscover(opts);
    if (info) return { session: await TpapSession.open(opts, info), reason: "stored" };
  }
  try {
    const session = await KlapSession.open(opts);
    return { session, reason: preferred === "KLAP" ? "stored" : "klap" };
  } catch (err) {
    if (!(err instanceof TapoTransportError) || err.kind !== "forbidden") throw err;
  }
  const info = await tpapDiscover(opts);
  if (!info)
    throw new TapoTransportError("protocol", "KLAP rejected (HTTP 403) and no TPAP offered");
  return { session: await TpapSession.open(opts, info), reason: "tpap-after-403" };
}
