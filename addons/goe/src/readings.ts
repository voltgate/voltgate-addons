// Abbildung der go-e-Schlüssel auf charger@1, charger.phases@1 und meter.power@1
import { GoeError, type GoeStatus } from "./client.js";

/** Gelesene Schlüssel (Filter von `/api/status`) */
export const STATUS_KEYS = [
  "alw",
  "car",
  "amp",
  "ama",
  "mca",
  "frc",
  "nrg",
  "wh",
  "eto",
  "psm",
  "pnp",
  "modelStatus",
  "sse",
  "rbc",
] as const;

export type ChargerStatus = "idle" | "connected" | "charging" | "complete" | "error";

/** `car`: Unknown/Error=0, Idle=1, Charging=2, WaitCar=3, Complete=4, Error=5 */
export const CAR_IDLE = 1;
const CAR_STATES: Record<number, ChargerStatus> = {
  1: "idle",
  2: "charging",
  3: "connected",
  4: "complete",
};

/** `frc` (forceState): Neutral=0, Off=1, On=2 */
export const FORCE_NEUTRAL = 0;
export const FORCE_OFF = 1;
export const FORCE_ON = 2;
/** `psm` (Phasenumschaltung): 1 = einphasig, 2 = dreiphasig; 0 (Automatik) setzen wir nie */
const PSM_PHASES: Record<number, 1 | 3> = { 1: 1, 2: 3 };
export const PHASES_PSM: Record<1 | 3, number> = { 1: 1, 3: 2 };

/** `nrg`: U (L1, L2, L3, N), I (L1, L2, L3), P (L1, L2, L3, N, Total), pf (L1, L2, L3, N) */
const NRG_CURRENTS = [4, 5, 6];
const NRG_POWER_TOTAL = 11;

export interface GoeReading {
  charger: {
    status: ChargerStatus;
    enabled: boolean;
    current: number;
    minCurrent: number;
    maxCurrent: number;
  };
  /** `null`, wenn die Wallbox keine Phasenumschaltung kennt (kein `psm`) */
  phases: 1 | 3 | null;
  meter: { power: number; energyImport: number; currents?: number[] };
}

export function chargerStatus(car: unknown): ChargerStatus {
  return (typeof car === "number" ? CAR_STATES[car] : undefined) ?? "error";
}

/**
 * Freigegeben ist die Wallbox mit `frc=2`, bei `frc=0` entscheidet ihre eigene Logik (`alw`). Fällt
 * `frc` von 1 oder 2 auf 0, stellt `devices.ts` den gemerkten Wert vor der Meldung wieder her. `alw`
 * gilt also nur, solange voltgate an dieser Wallbox noch kein `frc` beobachtet hat oder der Nutzer
 * Neutral mit angestecktem Auto zweimal gewählt hat (`ForceMemory`).
 */
export function isEnabled(status: GoeStatus): boolean {
  return status.frc === FORCE_ON || (status.frc !== FORCE_OFF && status.alw === true);
}

/** Seriennummer (`sse`) als Kennung oder `null`, wenn die Antwort keine enthält */
export function serialOf(status: GoeStatus): string | null {
  const { sse } = status;
  return typeof sse === "string" || typeof sse === "number" ? String(sse) : null;
}

export function phasesOf(status: GoeStatus): 1 | 3 | null {
  if (typeof status.psm !== "number") return null;
  return PSM_PHASES[status.psm] ?? (status.pnp === 1 ? 1 : 3);
}

export function parseStatus(status: GoeStatus): GoeReading {
  const charger = {
    status: chargerStatus(status.car),
    enabled: isEnabled(status),
    current: numberOf(status, "amp"),
    minCurrent: numberOf(status, "mca"),
    maxCurrent: numberOf(status, "ama"),
  };
  return { charger, phases: phasesOf(status), meter: meterOf(status) };
}

function meterOf(status: GoeStatus): GoeReading["meter"] {
  const nrg = status.nrg;
  if (!Array.isArray(nrg) || typeof nrg[NRG_POWER_TOTAL] !== "number")
    throw new GoeError("protocol", "nrg missing in status");
  const meter = { power: nrg[NRG_POWER_TOTAL], energyImport: numberOf(status, "eto") };
  const currents = NRG_CURRENTS.map((index): unknown => nrg[index]);
  return currents.every((value) => typeof value === "number")
    ? { ...meter, currents: currents }
    : meter;
}

function numberOf(status: GoeStatus, key: string): number {
  const value = status[key];
  if (typeof value !== "number") throw new GoeError("protocol", `${key} missing in status`);
  return value;
}
