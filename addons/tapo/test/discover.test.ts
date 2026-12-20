// `discover.scan` gegen den UDP-Fake: Ziele, Port und Reverse-DNS kommen aus dem gemockten `net.ts`
import { createTestAddonContext, FakeClock, waitFor } from "@voltgate/sdk/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scan } from "../src/discover.js";
import { BULB_ANSWER, plugAnswer, startFakeTdp, type FakeTdp } from "./fake-tdp.js";

interface NetMock {
  port: number;
  targets: string[];
  /** Reverse-DNS: IP → Name; fehlt die IP, schlägt die Abfrage fehl */
  names: Record<string, string>;
}

const net = vi.hoisted((): NetMock => ({ port: 0, targets: ["127.0.0.1"], names: {} }));

vi.mock("../src/net.js", () => ({
  get TDP_PORT() {
    return net.port;
  },
  broadcastTargets: () => net.targets,
  reverseName: async (ip: string) => {
    const name = net.names[ip];
    if (!name) throw new Error(`ENOTFOUND ${ip}`);
    return name;
  },
}));

let fake: FakeTdp | undefined;

afterEach(async () => {
  await fake?.close();
  fake = undefined;
  net.targets = ["127.0.0.1"];
  net.names = {};
});

const P100 = plugAnswer({
  device_model: "P100(EU)",
  ip: "192.168.178.30",
  mac: "BC-07-1D-00-00-02",
});

async function started(answers: Parameters<typeof startFakeTdp>[0]) {
  fake = await startFakeTdp(answers);
  net.port = fake.port;
  const clock = new FakeClock();
  const ctx = createTestAddonContext({ clock });
  return { ctx, clock, fake };
}

/** Scan starten, auf die Antworten des Fakes warten und die Uhr um 4 s vorstellen */
async function run(setup: Awaited<ReturnType<typeof started>>, replies: number) {
  const result = scan(setup.ctx);
  await waitFor(() => setup.fake.replies >= replies);
  // Die Antworten müssen noch beim Socket ankommen (Loopback, wenige ms)
  await new Promise((resolve) => setTimeout(resolve, 30));
  setup.clock.advance(4_000);
  return result;
}

describe("Tapo-Discovery über TDP", () => {
  it("findet zwei Steckdosen, aber nicht die Lampe; Anfrage mit Schlüssel und gültiger CRC", async () => {
    const setup = await started([plugAnswer(), P100, BULB_ANSWER]);
    net.names["192.168.178.117"] = "tapo110--waschmaschine";
    const devices = await run(setup, 3);
    expect(devices).toEqual([
      expect.objectContaining({
        ...{ name: "Tapo P110", host: "192.168.178.117" },
        details: { model: "P110", protocol: "KLAP", hostname: "tapo110--waschmaschine" },
      }),
      expect.objectContaining({
        ...{ name: "Tapo P100", host: "192.168.178.30" },
        details: { model: "P100", protocol: "KLAP" },
      }),
    ]);
    const [call] = setup.fake.calls;
    expect(call).toMatchObject({ crcOk: true, flags: 0x11 });
    expect(call?.rsaKey).toMatch(/^-----BEGIN PUBLIC KEY-----/);
    expect(setup.ctx.lines.join("\n")).toMatch(/tapo scan finished.*targets=1 answers=3 plugs=2/);
    expect(setup.ctx.lines.join("\n")).toMatch(
      /tapo answer skipped.*ip=192.168.178.40.*reason=type/,
    );
  });

  it("sendet dreimal und zählt je IP nur die erste Antwort", async () => {
    const setup = await started([plugAnswer(), plugAnswer({ mac: "anders" })]);
    const devices = await run(setup, 2);
    await waitFor(() => setup.fake.calls.length === 3);
    expect(devices).toHaveLength(1);
    expect(devices[0]?.mac).toBe("BC-07-1D-00-00-01");
  });

  it("überspringt kaputte Antworten und liefert ohne Antwort eine leere Liste", async () => {
    const setup = await started([Buffer.from("{kaputt")]);
    expect(await run(setup, 1)).toEqual([]);
    expect(setup.ctx.lines.join("\n")).toMatch(/tapo answer skipped.*reason=invalid/);
    const silent = await started([]);
    const result = scan(silent.ctx);
    await waitFor(() => silent.fake.calls.length === 1);
    silent.clock.advance(4_000);
    expect(await result).toEqual([]);
  });

  it("meldet Sendefehler als warn und liefert eine leere Liste", async () => {
    const setup = await started([plugAnswer()]);
    net.targets = ["::1"];
    const result = scan(setup.ctx);
    await new Promise((resolve) => setTimeout(resolve, 30));
    setup.clock.advance(4_000);
    expect(await result).toEqual([]);
    expect(setup.ctx.lines.join("\n")).toMatch(/level=warn.*tapo scan failed.*send failed/);
  });

  it("sucht ohne Schnittstelle nicht", async () => {
    const setup = await started([plugAnswer()]);
    net.targets = [];
    expect(await scan(setup.ctx)).toEqual([]);
    expect(setup.fake.calls).toEqual([]);
  });

  it("belegt die E-Mail aus dem KV vor, nie das Passwort", async () => {
    const setup = await started([plugAnswer()]);
    setup.ctx.kvData.set("account.email", "user@example.com");
    const [device] = await run(setup, 1);
    expect(device?.config).toEqual({ host: "192.168.178.117", email: "user@example.com" });
    expect(JSON.stringify(device)).not.toMatch(/password/);
    expect(setup.ctx.lines.join("\n")).not.toContain("user@example.com");
  });

  it("rechnet im Zeitraffer in echte Zeit um", async () => {
    const setup = await started([plugAnswer()]);
    const scaled = Object.assign(Object.create(setup.clock) as FakeClock, { timeScale: 60 });
    const ctx = { ...setup.ctx, clock: scaled };
    const result = scan(ctx);
    await waitFor(() => setup.fake.replies >= 1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    // Nach 3 s echter Zeit (180 s Uhr-Zeit) sind alle drei Sendungen raus, das Ende noch nicht
    setup.clock.advance(4_000 * 59);
    await waitFor(() => setup.fake.calls.length === 3);
    let done = false;
    void result.then(() => (done = true));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(done).toBe(false);
    setup.clock.advance(4_000);
    expect(await result).toHaveLength(1);
  });
});
