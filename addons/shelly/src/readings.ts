// Zustand und Messwerte lesen bzw. schalten, je nach Generation (Gen1 REST, Gen2+ RPC)
import { ShellyError, type ShellyClient } from "./client.js";

export interface SwitchReading {
  on: boolean;
  /** Leistung in W; `null` bei Geräten ohne Messung */
  power: number | null;
  /** Zählerstand in Wh */
  energy: number | null;
}

export interface MeterReading {
  power: number;
  energyImport: number | null;
  energyExport: number | null;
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

export async function readSwitch(client: ShellyClient, channel: number): Promise<SwitchReading> {
  const { gen } = await client.deviceInfo();
  if (gen >= 2) {
    const status = await client.rpc("Switch.GetStatus", { id: channel });
    const energy = num(obj(status.aenergy).total);
    return { on: status.output === true, power: num(status.apower), energy };
  }
  const status = await client.get("/status");
  const relay = Array.isArray(status.relays) ? obj(status.relays[channel]) : null;
  if (!relay || typeof relay.ison !== "boolean")
    throw new ShellyError("protocol", `No relay ${channel}`);
  const meter = Array.isArray(status.meters) ? obj(status.meters[channel]) : {};
  return { on: relay.ison, power: num(meter.power), energy: wattMinutesToWh(num(meter.total)) };
}

export async function setSwitch(client: ShellyClient, channel: number, on: boolean): Promise<void> {
  const { gen } = await client.deviceInfo();
  if (gen >= 2) await client.rpc("Switch.Set", { id: channel, on });
  else await client.get(`/relay/${channel}?turn=${on ? "on" : "off"}`);
}

export async function readMeter(client: ShellyClient, channel: number): Promise<MeterReading> {
  const { gen } = await client.deviceInfo();
  if (gen >= 2) return meterOfGen2(await client.rpc("Shelly.GetStatus"), channel);
  return meterOfGen1(await client.get("/status"), channel);
}

/** EM (Pro 3EM, Summe), EM1 (Pro EM, EM Gen3), PM1 (Plus PM Mini) oder Switch mit Messung */
export function meterOfGen2(status: Json, channel: number): MeterReading {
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

function reading(power: unknown, energyImport: unknown, energyExport: unknown): MeterReading {
  const value = num(power);
  if (value === null) throw new ShellyError("protocol", "No meter with a power value");
  return { power: value, energyImport: num(energyImport), energyExport: num(energyExport) };
}

/** Shelly 3EM: Summe der drei Phasen; EM: Kanal; PM-Geräte: `meters[]` in Wattminuten */
export function meterOfGen1(status: Json, channel: number): MeterReading {
  const emeters = Array.isArray(status.emeters) ? status.emeters.map(obj) : [];
  if (emeters.length > 0) {
    const used = emeters.length === 3 ? emeters : [obj(emeters[channel])];
    const sum = (key: string) => used.reduce((total, each) => total + (num(each[key]) ?? 0), 0);
    return { power: sum("power"), energyImport: sum("total"), energyExport: sum("total_returned") };
  }
  const meter = Array.isArray(status.meters) ? obj(status.meters[channel]) : {};
  const power = num(meter.power);
  if (power === null) throw new ShellyError("protocol", `No meter ${channel}`);
  return { power, energyImport: wattMinutesToWh(num(meter.total)), energyExport: null };
}
