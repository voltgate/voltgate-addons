// Discovery über mDNS `_shelly._tcp` (Gen2+): `GET /shelly` liefert Modell, MAC und Firmware
import type { DiscoveredDevice, MdnsService } from "@voltgate/sdk/worker";
import { ShellyClient } from "./client.js";
import { modelName } from "./detect.js";

export async function identify(service: MdnsService): Promise<DiscoveredDevice | null> {
  const host = service.addresses[0];
  if (!host) return null;
  const port = service.port || 80;
  const client = new ShellyClient({ host, port, user: "admin", password: "" });
  const info = await client.deviceInfo();
  return {
    // Ein Typ für alle Shellys; was das Gerät kann, erkennt der Verbindungstest
    type: "shelly",
    name: info.name ?? modelName(info),
    host,
    mac: info.mac,
    config: { host, port },
    details: { model: info.model, gen: info.gen, fw: info.fw },
  };
}
