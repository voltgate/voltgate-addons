// Wahl des Protokolls: zuerst das zuletzt erkannte; sonst KLAP `handshake1`. Antwortet das Gerät
// mit 403, fragt `discover`, ob es TPAP spricht (ein Gerät im TPAP-Modus lehnt KLAP so ab)
import { TapoTransportError } from "./errors.js";
import { KlapSession } from "./klap.js";
import type { ProtocolName, SessionOptions, TapoSession } from "./session.js";
import { tpapDiscover, TpapSession } from "./tpap/protocol.js";

export async function openSession(
  opts: SessionOptions,
  preferred?: ProtocolName,
): Promise<TapoSession> {
  if (preferred === "TPAP") {
    const info = await tpapDiscover(opts);
    if (info) return TpapSession.open(opts, info);
  }
  try {
    return await KlapSession.open(opts);
  } catch (err) {
    if (!(err instanceof TapoTransportError) || err.kind !== "forbidden") throw err;
  }
  const info = await tpapDiscover(opts);
  if (!info)
    throw new TapoTransportError("protocol", "KLAP rejected (HTTP 403) and no TPAP offered");
  return TpapSession.open(opts, info);
}
