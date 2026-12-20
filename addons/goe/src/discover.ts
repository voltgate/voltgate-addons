// Discovery über mDNS `_go-e_go-eCharger._tcp` (go-e V3/V4): alles aus den TXT-Einträgen, ohne HTTP.
// So erscheint die Wallbox auch, solange die HTTP-API v2 in der go-e-App noch aus ist; das meldet
// erst der Verbindungstest. Bekannte Geräte erkennt der Core an der IP (TXT hat keine MAC).
import type { DiscoveredDevice, MdnsService } from "@voltgate/sdk/worker";

const MAX_NAME = 80;
const MAX_DETAIL = 200;

export function identify(service: MdnsService): DiscoveredDevice | null {
  const host = hostOf(service.addresses);
  const serial = text(service.txt.serial);
  if (!host || !serial) return null;
  const name = text(service.txt.friendly_name) ?? text(service.txt.fna) ?? `go-eCharger ${serial}`;
  return {
    type: "goe-charger",
    name: name.slice(0, MAX_NAME),
    host,
    config: { host, port: service.port || 80 },
    details: detailsOf(service.txt, serial),
  };
}

/** Erste IPv4-Adresse, sonst die erste überhaupt */
function hostOf(addresses: string[]): string | undefined {
  return addresses.find((address) => !address.includes(":")) ?? addresses[0];
}

/** Modell · Seriennummer · Firmware, nur vorhandene Werte */
function detailsOf(txt: Record<string, string>, serial: string): Record<string, string> {
  const details: Record<string, string> = {};
  const model = text(txt.devicetype);
  const fw = text(txt.version);
  if (model) details.model = model.slice(0, MAX_DETAIL);
  details.serial = serial.slice(0, MAX_DETAIL);
  if (fw) details.fw = fw.slice(0, MAX_DETAIL);
  return details;
}

/** Leere Werte gelten als fehlend */
function text(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
