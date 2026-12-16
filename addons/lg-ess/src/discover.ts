// mDNS `_pmsctrl._tcp` (Instanz `LGE_ESS-…`): Das Modell verrät die Suche nicht, Home 8/10 ist
// vorausgewählt; das Passwort trägt der Nutzer im Dialog ein
import type { DiscoveredDevice, MdnsService } from "@voltgate/sdk/worker";

export function identify(service: MdnsService): DiscoveredDevice | null {
  const host = service.addresses[0] ?? service.host;
  if (!host) return null;
  const name = service.name.startsWith("LGE_ESS") ? service.name : "LG ESS";
  const details = { service: service.name };
  return { type: "lg-ess-home-8-10", name, host, config: { host }, details };
}
