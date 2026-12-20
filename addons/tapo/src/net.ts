// Netz des TDP-Probes: Ziele sind die Broadcast-Adressen jeder IPv4-Schnittstelle (ein Broadcast nur
// an 255.255.255.255 ginge unter Linux nur über die Standardroute), dazu Reverse-DNS für den
// Hostnamen. Eigenes Modul, damit Tests Ziele, Port und DNS über `vi.mock` ersetzen.
import { promises as dns } from "node:dns";
import { networkInterfaces, type NetworkInterfaceInfo } from "node:os";

export const TDP_PORT = 20002;

/** Broadcast-Adressen aller IPv4-Schnittstellen außer Loopback, ohne Doppelte */
export function broadcastTargets(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces(),
): string[] {
  const targets = Object.values(interfaces)
    .flatMap((entries) => entries ?? [])
    .filter((entry) => isIPv4Family(entry.family) && !entry.internal)
    .map((entry) => broadcastOf(entry.address, entry.netmask));
  return [...new Set(targets)];
}

/** `192.168.178.20` mit `255.255.255.0` → `192.168.178.255` */
export function broadcastOf(address: string, netmask: string): string {
  const ip = octets(address);
  const mask = octets(netmask);
  return ip.map((part, i) => (part | (~(mask[i] ?? 0) & 0xff)) & 0xff).join(".");
}

function octets(address: string): number[] {
  return address.split(".").map((part) => Number(part));
}

/** Je nach Node-Version `"IPv4"` oder `4` */
function isIPv4Family(family: string | number): boolean {
  return family === "IPv4" || family === 4;
}

/** Erstes Label des Namens aus Reverse-DNS, z. B. `tapo110--waschmaschine` */
export async function reverseName(ip: string): Promise<string | undefined> {
  const [name] = await dns.reverse(ip);
  return name?.split(".")[0] || undefined;
}
