import type { NetworkInterfaceInfo } from "node:os";
import { describe, expect, it } from "vitest";
import { broadcastOf, broadcastTargets } from "../src/net.js";

function v4(address: string, netmask: string, internal = false): NetworkInterfaceInfo {
  return { address, netmask, family: "IPv4", mac: "00:00:00:00:00:00", internal, cidr: null };
}

describe("Broadcast-Ziele", () => {
  it("berechnet die Broadcast-Adresse aus Adresse und Maske", () => {
    expect(broadcastOf("192.168.178.20", "255.255.255.0")).toBe("192.168.178.255");
    expect(broadcastOf("10.1.2.3", "255.255.0.0")).toBe("10.1.255.255");
    expect(broadcastOf("172.16.5.9", "255.255.255.252")).toBe("172.16.5.11");
  });

  it("nimmt jede IPv4-Schnittstelle außer Loopback, ohne Doppelte", () => {
    const ipv6: NetworkInterfaceInfo = {
      ...{ address: "fe80::1", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6" },
      ...{ mac: "00:00:00:00:00:00", internal: false, cidr: null, scopeid: 1 },
    };
    const targets = broadcastTargets({
      lo0: [v4("127.0.0.1", "255.0.0.0", true)],
      en0: [v4("192.168.178.20", "255.255.255.0"), ipv6],
      en1: [v4("192.168.178.21", "255.255.255.0")],
      wg0: [v4("10.8.0.2", "255.255.255.0")],
      none: undefined,
    });
    expect(targets).toEqual(["192.168.178.255", "10.8.0.255"]);
    expect(broadcastTargets({})).toEqual([]);
  });
});
