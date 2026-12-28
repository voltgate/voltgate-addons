// Zustand und Messwerte lesen bzw. schalten, je nach Generation (Gen1 REST, Gen2+ RPC). Jede
// Abfrage liefert auch die MAC (`sys.mac` bzw. `mac`) als Kennung; Schutzabschaltungen (Gen2+
// `switch:<ch>.errors`, Gen1 `overpower`/`overtemperature`) sind Fehler. Meldet ein Zähler (Gen2+)
// Fehler, gilt der Wert nur, wenn Leistung und Strom nicht betroffen sind (`meterFlags`)
import { ShellyError, type ShellyClient } from "./client.js";

export interface SwitchReading {
  on: boolean;
  /** MAC aus dem Status; `null`, wenn sie fehlt */
  mac: string | null;
  /** Leistung in W; `null` bei Geräten ohne Messung */
  power: number | null;
  /** Zählerstand in Wh */
  energy: number | null;
}

export interface MeterReading {
  /** MAC aus dem Status; `null`, wenn sie fehlt */
  mac: string | null;
  power: number;
  energyImport: number | null;
  energyExport: number | null;
  /** Meldungen des Zählers, die den Wert nicht ungültig machen (nur Gen2+, fürs Log) */
  flags: string[];
}

type Json = Record<string, unknown>;

function obj(value: unknown): Json {
  return typeof value === "object" && value !== null ? (value as Json) : {};
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Gen1 zählt bei PM-Geräten (`meters[].total`) in Wattminuten */
export function wattMinutesToWh(total: number | null): number | null {
  return total === null ? null : total / 60;
}

/** MAC aus `Shelly.GetStatus` (`sys.mac`) bzw. Gen1 `/status` (`mac`) */
export function macOf(gen: number, status: Json): string | null {
  const mac = gen >= 2 ? obj(status.sys).mac : status.mac;
  return typeof mac === "string" && mac !== "" ? mac : null;
}

/** Schutzabschaltung: `protection` mit den gemeldeten Werten in `values` (fürs Log) */
export class ProtectionError extends ShellyError {
  constructor(readonly values: Json) {
    super("protection", "shelly.status.protection");
  }
}

export async function readSwitch(client: ShellyClient, channel: number): Promise<SwitchReading> {
  const { gen } = await client.deviceInfo();
  if (gen >= 2) return switchOfGen2(await client.rpc("Shelly.GetStatus"), channel);
  return switchOfGen1(await client.get("/status"), channel);
}

/** `switch:<ch>` aus `Shelly.GetStatus`; `errors` (nicht leer) ist eine Schutzabschaltung */
export function switchOfGen2(status: Json, channel: number): SwitchReading {
  const sw = status[`switch:${channel}`];
  if (typeof sw !== "object" || sw === null)
    throw new ShellyError("protocol", `No switch ${channel}`);
  const state = obj(sw);
  if (Array.isArray(state.errors) && state.errors.length > 0)
    throw new ProtectionError({ errors: state.errors });
  const energy = num(obj(state.aenergy).total);
  // Ohne `output` lieber Fehler als „aus“: die Regelung würde sonst einen Wechsel sehen
  if (typeof state.output !== "boolean")
    throw new ShellyError("protocol", `switch:${channel} without output`);
  const mac = macOf(2, status);
  return { on: state.output, power: num(state.apower), energy, mac };
}

/** Gen1: `relays[ch]` mit `overpower`/`overtemperature`, dazu `overtemperature` des Geräts */
export function switchOfGen1(status: Json, channel: number): SwitchReading {
  const relay = Array.isArray(status.relays) ? obj(status.relays[channel]) : null;
  if (!relay || typeof relay.ison !== "boolean")
    throw new ShellyError("protocol", `No relay ${channel}`);
  const flags = { overpower: relay.overpower, overtemperature: relay.overtemperature };
  const device = { deviceOvertemperature: status.overtemperature };
  if ([...Object.values(flags), ...Object.values(device)].includes(true))
    throw new ProtectionError({ ...flags, ...device });
  const meter = Array.isArray(status.meters) ? obj(status.meters[channel]) : {};
  const energy = wattMinutesToWh(num(meter.total));
  return { on: relay.ison, power: num(meter.power), energy, mac: macOf(1, status) };
}

export async function setSwitch(client: ShellyClient, channel: number, on: boolean): Promise<void> {
  const { gen } = await client.deviceInfo();
  if (gen >= 2) await client.rpc("Switch.Set", { id: channel, on });
  else await client.get(`/relay/${channel}?turn=${on ? "on" : "off"}`);
}

export async function readMeter(client: ShellyClient, channel: number): Promise<MeterReading> {
  const { gen } = await client.deviceInfo();
  const status = gen >= 2 ? await client.rpc("Shelly.GetStatus") : await client.get("/status");
  const reading = gen >= 2 ? meterOfGen2(status, channel) : meterOfGen1(status, channel);
  return { ...reading, mac: macOf(gen, status) };
}

type MeterValues = Omit<MeterReading, "mac">;

/** Meldungen, bei denen Leistung oder Strom nicht stimmen (Shelly-API, `EM`/`EM1`/`PM1`/`Switch`) */
const METER_FAILURES = new Set([
  "power_meter_failure",
  "ct_type_not_set",
  "out_of_range:active_power",
  "out_of_range:act_power",
  "out_of_range:apower",
  "out_of_range:current",
]);

export interface MeterFlags {
  /** Der Messwert gilt nicht */
  failures: string[];
  /** Nur ein Hinweis (Spannung, Scheinleistung, Phasenfolge, Neutralleiter, Unbekanntes) */
  notes: string[];
}

/** Fehlerlisten je Komponente; die Phase steht vor der Meldung (`b:out_of_range:current`) */
const ERROR_LISTS = [
  ["errors", ""],
  ["a_errors", "a:"],
  ["b_errors", "b:"],
  ["c_errors", "c:"],
  ["n_errors", "n:"],
] as const;

/** Meldungen des Zählers aus `Shelly.GetStatus`, getrennt nach ihrer Wirkung auf den Messwert */
export function meterFlags(status: Json, channel: number): MeterFlags {
  const component = obj(
    status["em:0"] ??
      status[`em1:${channel}`] ??
      status[`pm1:${channel}`] ??
      status[`switch:${channel}`],
  );
  const result: MeterFlags = { failures: [], notes: [] };
  for (const [key, phase] of ERROR_LISTS) {
    const list: unknown[] = Array.isArray(component[key]) ? component[key] : [];
    for (const flag of list.map(String)) {
      const failed = key !== "n_errors" && METER_FAILURES.has(flag);
      result[failed ? "failures" : "notes"].push(`${phase}${flag}`);
    }
  }
  return result;
}

/** Messwert mit den Hinweisen des Zählers; meldet er einen Fehler der Messung, wirft es */
export function meterOfGen2(status: Json, channel: number): MeterValues {
  const { failures, notes } = meterFlags(status, channel);
  if (failures.length > 0)
    throw new ShellyError("protocol", `Meter reports ${failures.join(", ")}`);
  return { ...valuesOfGen2(status, channel), flags: notes };
}

/** EM (Pro 3EM, Summe), EM1 (Pro EM, EM Gen3), PM1 (Plus PM Mini) oder Switch mit Messung */
function valuesOfGen2(status: Json, channel: number): MeterValues {
  const em = status["em:0"];
  if (em) {
    const data = obj(status["emdata:0"]);
    return reading(obj(em).total_act_power, data.total_act, data.total_act_ret);
  }
  const em1 = status[`em1:${channel}`];
  if (em1) {
    const data = obj(status[`em1data:${channel}`]);
    return reading(obj(em1).act_power, data.total_act_energy, data.total_act_ret_energy);
  }
  const pm = obj(status[`pm1:${channel}`] ?? status[`switch:${channel}`]);
  return reading(pm.apower, obj(pm.aenergy).total, obj(pm.ret_aenergy).total);
}

function reading(power: unknown, energyImport: unknown, energyExport: unknown): MeterValues {
  const value = num(power);
  if (value === null) throw new ShellyError("protocol", "No meter with a power value");
  const energy = { energyImport: num(energyImport), energyExport: num(energyExport) };
  return { power: value, ...energy, flags: [] };
}

/**
 * Shelly 3EM: Summe der drei Phasen; EM: Kanal; PM-Geräte: `meters[]` in Wattminuten. Jede genutzte
 * Phase bzw. jeder Kanal braucht `power` und darf nicht `is_valid: false` sein (sonst Fehler statt
 * einer zu kleinen Summe); fehlende Energiezähler zählen 0 bzw. entfallen.
 */
export function meterOfGen1(status: Json, channel: number): MeterValues {
  const emeters = Array.isArray(status.emeters) ? status.emeters.map(obj) : [];
  if (emeters.length > 0) {
    const used = emeters.length === 3 ? emeters : [obj(emeters[channel])];
    const power = used.reduce((total, each, i) => total + checkedPower(each, `emeter ${i}`), 0);
    const sum = (key: string) => used.reduce((total, each) => total + (num(each[key]) ?? 0), 0);
    const energy = { energyImport: sum("total"), energyExport: sum("total_returned") };
    return { power, ...energy, flags: [] };
  }
  const meter = Array.isArray(status.meters) ? obj(status.meters[channel]) : {};
  const power = checkedPower(meter, `meter ${channel}`);
  const energyImport = wattMinutesToWh(num(meter.total));
  return { power, energyImport, energyExport: null, flags: [] };
}

/** `power` einer Phase bzw. eines Kanals; ungültig (`is_valid: false`) oder fehlend wirft */
function checkedPower(entry: Json, label: string): number {
  if (entry.is_valid === false) throw new ShellyError("protocol", `${label} is not valid`);
  const power = num(entry.power);
  if (power === null) throw new ShellyError("protocol", `${label} without power`);
  return power;
}
