// „Verbindung testen“: Firmware (`pms_version`), Modell, Steuerbarkeit der Batterie und eine Abfrage
import type { TestResult } from "@voltgate/sdk/worker";
import type { EssConnection } from "./connection.js";
import { validLimits, type SocLimits } from "./control.js";
import { EssError } from "./http.js";
import {
  CONTROL_MIN_BUILD,
  detectModel,
  firmwareBuild,
  parseHome,
  pmsVersionOf,
  type EssModel,
} from "./readings.js";

/** `ess`: PV und Batterie; `grid`: Netzzähler */
export type EssPart = "ess" | "grid";

const MODEL_NAMES: Record<EssModel, string> = {
  "home-8-10": "LG ESS Home 8/10",
  "home-15": "LG ESS Home 15",
};

/** Was die Verbindung kann: `battery.control@1` erst ab PMS-Build 7430 */
export function essProvides(part: EssPart, controllable: boolean): string[] {
  if (part === "grid") return ["meter.power@1"];
  return ["meter.power@1", "battery@1", ...(controllable ? ["battery.control@1"] : [])];
}

/** Teil `ess`: ungültige Grenzen scheitern vor jeder Anfrage an das ESS */
export async function testConnection(
  connection: EssConnection,
  part: EssPart,
  limits: SocLimits,
): Promise<TestResult> {
  if (part === "ess" && !validLimits(limits)) {
    const params = { minSoc: limits.minSoc, maxSoc: limits.maxSoc };
    return { ok: false, message: { key: "lg-ess.test.limits", params } };
  }
  try {
    const firmware = pmsVersionOf(await connection.systemInfo());
    return resultOf(part, firmware, await connection.home());
  } catch (err) {
    const kind = err instanceof EssError ? err.kind : "network";
    const key = kind === "auth" ? kind : "failed";
    const error = err instanceof Error ? err.message : String(err);
    return { ok: false, message: { key: `lg-ess.test.${key}`, params: { error } } };
  }
}

/** Erfolgreicher Test: Modell aus den Feldern, Steuerung nach Firmware-Build */
function resultOf(part: EssPart, firmware: string, body: unknown): TestResult {
  const model = detectModel(body);
  const reading = parseHome(model, body);
  const controllable = (firmwareBuild(firmware) ?? 0) >= CONTROL_MIN_BUILD;
  const key = controllable ? "lg-ess.test.ok" : "lg-ess.test.okNoControl";
  const name = part === "grid" ? "LG ESS" : MODEL_NAMES[model];
  const details = { firmware, controllable, model, reading };
  const message = { key, params: { firmware, model: MODEL_NAMES[model] } };
  return { ok: true, message, provides: essProvides(part, controllable), model: name, details };
}
