// Discovery über mDNS `_shelly._tcp` (Gen2+): `GET /shelly` liefert Modell, MAC und Firmware
import type { DiscoveredDevice, MdnsService } from "@voltgate/sdk/worker";
import { ShellyClient, type ShellyInfo } from "./client.js";

/** Reine Messgeräte: EM (Pro 3EM), EM1 (Pro EM, EM Gen3), PM1 (Plus PM Mini) */
export function isMeter(info: Pick<ShellyInfo, "app">): boolean {
  return /EM|PMMini/.test(info.app);
}

export async function identify(service: MdnsService): Promise<DiscoveredDevice | null> {
  const host = service.addresses[0];
  if (!host) return null;
  const port = service.port || 80;
  const client = new ShellyClient({ host, port, user: "admin", password: "" });
  const info = await client.deviceInfo();
  return {
    type: isMeter(info) ? "shelly-meter" : "shelly",
    name: info.name ?? `Shelly ${info.app}`,
    host,
    mac: info.mac,
    config: { host, port },
    details: { model: info.model, gen: info.gen, fw: info.fw },
  };
}
