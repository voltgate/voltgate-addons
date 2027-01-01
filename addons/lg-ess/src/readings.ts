// Antwort von `POST /v1/user/essinfo/home`. Home 8/10: Beträge als Strings in W, das Vorzeichen
// steht in `direction.*`. Home 15: ganze Zahlen in 100 W (`*_01kW`). Felder wie evcc `lgpcs` (MIT)
import { EssError } from "./http.js";

export type EssModel = "home-8-10" | "home-15";

export interface EssReading {
  /** PV-Leistung in W */
  pv: number;
  /** Netz in W, positiv = Bezug */
  grid: number;
  /** Batterie in W, positiv = Entladen */
  battery: number;
  /** Ladestand in % */
  soc: number;
}

/** Ab diesem Build (Suffix von `pms_version`) nimmt das ESS `backup_soc` an */
export const CONTROL_MIN_BUILD = 7430;

type Section = Record<string, unknown>;

const FIELDS: Record<EssModel, { pv: string; grid: string; battery: string; scale: number }> = {
  "home-8-10": { pv: "pcs_pv_total_power", grid: "grid_power", battery: "batconv_power", scale: 1 },
  "home-15": {
    pv: "pv_total_power_01kW",
    grid: "grid_power_01kW",
    battery: "batt_conv_power_01kW",
    scale: 100,
  },
};

/** Erkennt das Modell an den Feldern (für den Netzzähler, der beide Modelle kennt) */
export function detectModel(body: unknown): EssModel {
  return FIELDS["home-15"].grid in sectionOf(body, "statistics") ? "home-15" : "home-8-10";
}

export function parseHome(model: EssModel, body: unknown): EssReading {
  const statistics = sectionOf(body, "statistics");
  const direction = sectionOf(body, "direction");
  const fields = FIELDS[model];
  if (!(fields.grid in statistics)) {
    const other = model === "home-15" ? "Home 8/10" : "Home 15";
    throw new EssError("model", `${fields.grid} missing (is it a ${other}?)`);
  }
  const value = (key: string) => numberOf(statistics, key) * fields.scale;
  const selling = numberOf(direction, "is_grid_selling_") > 0;
  const discharging = numberOf(direction, "is_battery_discharging_") > 0;
  return {
    pv: value(fields.pv),
    grid: selling ? -value(fields.grid) : value(fields.grid),
    battery: discharging ? value(fields.battery) : -value(fields.battery),
    soc: numberOf(statistics, "bat_user_soc"),
  };
}

/**
 * Richtungsfelder (`direction.*`) fürs Log, z. B. `is_grid_selling_` → `isGridSelling`; leer, wenn
 * die Antwort keine hat
 */
export function directionOf(body: unknown): Record<string, string | number> {
  const direction = (body as Section | null)?.direction;
  if (typeof direction !== "object" || direction === null) return {};
  const fields: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(direction as Section)) {
    if (typeof value === "string" || typeof value === "number") fields[camelCase(key)] = value;
  }
  return fields;
}

function camelCase(key: string): string {
  return key
    .replace(/_+$/, "")
    .replace(/_([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());
}

/** Build-Nummer aus `pms_version` (die vier Ziffern nach dem letzten Punkt) */
export function firmwareBuild(pmsVersion: string): number | null {
  const match = /\.(\d{4})$/.exec(pmsVersion.trim());
  return match ? Number(match[1]) : null;
}

/** `pms_version` aus `POST /v1/user/setting/systeminfo` */
export function pmsVersionOf(body: unknown): string {
  const version = sectionOf(body, "version").pms_version;
  if (typeof version !== "string") throw new EssError("protocol", "pms_version missing");
  return version;
}

/** Was das Addon aus der Systeminfo nutzt; Seriennummern und alle übrigen Felder liest es nicht */
export interface SystemInfo {
  version: string;
  /** Modell des Wechselrichters (`pms.model`), z. B. `D008KE1N211` */
  inverter?: string;
  /** Kapazität der Batterie wie gemeldet (`batt.capacity`) */
  batteryCapacity?: string;
}

/** Antwort von `POST /v1/user/setting/systeminfo`; nur `pms_version` ist Pflicht */
export function systemInfoOf(body: unknown): SystemInfo {
  const version = pmsVersionOf(body);
  const inverter = optionalText(body, "pms", "model");
  const batteryCapacity = optionalText(body, "batt", "capacity");
  return { version, ...(inverter && { inverter }), ...(batteryCapacity && { batteryCapacity }) };
}

/** Längere Texte aus dem Gerät schneidet das Addon ab, bevor sie ins Log gehen */
const MAX_TEXT = 40;

function textOf(raw: unknown): string | undefined {
  if (typeof raw !== "string" && typeof raw !== "number") return undefined;
  return String(raw).trim().slice(0, MAX_TEXT) || undefined;
}

function optionalText(body: unknown, name: string, key: string): string | undefined {
  const section = (body as Section | null)?.[name];
  if (typeof section !== "object" || section === null) return undefined;
  return textOf((section as Section)[key]);
}

/**
 * Phasen des Anschlusses nach dem Wechselrichter: Home 8 und Home 10 speisen laut Datenblatt dreiphasig
 * ein (3-NPE 400 V). Für andere Modelle ist der Anschluss nicht belegt: `null`, dann gilt in voltgate das
 * Feld am Speicher
 */
export function phasesOf(inverter: string | undefined): 3 | null {
  return inverter !== undefined && /^D0(08|10)K/i.test(inverter) ? 3 : null;
}

/** Einstellungen der Batterie aus `POST /v1/user/setting/batt` (Felder nach evcc #16637) */
export interface BatterySettings {
  /** Backup-Modus an (`backup_setting`) */
  backup: boolean;
  /** Reserve in % (`backup_soc`) */
  backupSoc: number;
  /** Netzladen an (`auto_charge`) */
  autocharge: boolean;
  /** Weitere Einstellungen nur fürs Log, soweit vorhanden */
  extra?: Record<string, string>;
}

const EXTRA_SETTINGS = ["alg_setting", "winter_setting", "winter_status", "safety_soc"];

export function parseBatterySettings(body: unknown): BatterySettings {
  if (typeof body !== "object" || body === null)
    throw new EssError("protocol", "setting/batt: no settings in response");
  const settings = body as Section;
  return {
    backup: switchOf(settings, "backup_setting"),
    backupSoc: numberOf(settings, "backup_soc"),
    autocharge: switchOf(settings, "auto_charge"),
    extra: extraOf(settings),
  };
}

function extraOf(settings: Section): Record<string, string> {
  const extra: Record<string, string> = {};
  for (const key of EXTRA_SETTINGS) {
    const text = textOf(settings[key]);
    if (text !== undefined) extra[camelCase(key)] = text;
  }
  return extra;
}

const SWITCH_VALUES = new Map<unknown, boolean>([
  ...([
    ["on", true],
    ["1", true],
    [1, true],
    [true, true],
  ] as const),
  ...([
    ["off", false],
    ["0", false],
    [0, false],
    [false, false],
  ] as const),
]);

/** Schalter als `"on"`/`"off"`, `"1"`/`"0"` oder Zahl; anderes ist ein Fehler */
function switchOf(section: Section, key: string): boolean {
  const value = SWITCH_VALUES.get(section[key]);
  if (value === undefined) throw new EssError("protocol", `${key} missing or not a switch`);
  return value;
}

function sectionOf(body: unknown, name: string): Section {
  const section = (body as Section | null)?.[name];
  if (typeof section !== "object" || section === null)
    throw new EssError("protocol", `${name} missing in response`);
  return section as Section;
}

/** Home 8/10 liefert Strings, Home 15 Zahlen */
function numberOf(section: Section, key: string): number {
  const raw = section[key];
  const value = typeof raw === "string" ? Number(raw) : raw;
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new EssError("protocol", `${key} missing or not a number`);
  return value;
}
