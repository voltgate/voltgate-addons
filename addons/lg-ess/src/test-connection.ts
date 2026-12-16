// „Verbindung testen“: Firmware (`pms_version`), Steuerbarkeit der Batterie und eine Abfrage
import type { TestResult } from "@voltgate/sdk/worker";
import type { EssConnection } from "./connection.js";
import { EssError } from "./http.js";
import {
  CONTROL_MIN_BUILD,
  detectModel,
  firmwareBuild,
  parseHome,
  pmsVersionOf,
  type EssModel,
} from "./readings.js";

/** `model` `null`: Modell aus der Antwort erkennen (Netzzähler) */
export async function testConnection(
  connection: EssConnection,
  model: EssModel | null,
): Promise<TestResult> {
  try {
    const firmware = pmsVersionOf(await connection.systemInfo());
    const body = await connection.home();
    const reading = parseHome(model ?? detectModel(body), body);
    const controllable = (firmwareBuild(firmware) ?? 0) >= CONTROL_MIN_BUILD;
    const key = controllable ? "lg-ess.test.ok" : "lg-ess.test.okNoControl";
    const details = { firmware, controllable, model: model ?? detectModel(body), reading };
    return { ok: true, message: { key, params: { firmware } }, details };
  } catch (err) {
    const kind = err instanceof EssError ? err.kind : "network";
    const key = kind === "auth" || kind === "model" ? kind : "failed";
    const error = err instanceof Error ? err.message : String(err);
    return { ok: false, message: { key: `lg-ess.test.${key}`, params: { error } } };
  }
}
