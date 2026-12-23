import { createTestAddonContext, createTestDeviceContext, FakeClock } from "@voltgate/sdk/testing";
import type { DeviceHandle, DeviceType, SettingValues, VoltgateEvent } from "@voltgate/sdk/worker";
import { afterEach, describe, expect, it } from "vitest";
import { isQuiet, wants } from "../src/filter.js";
import addon from "../src/worker.js";
import { startFakeReceiver, type FakeReceiver } from "./fake-receiver.js";

const NOON = Date.parse("2026-01-10T12:00:00+01:00");
const TZ = "Europe/Berlin";

const fakes: FakeReceiver[] = [];
const handles: DeviceHandle[] = [];

afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.stop?.();
  await addon.stop?.();
  for (const fake of fakes.splice(0)) await fake.close();
});

function event(name: string, data: Record<string, unknown> = {}): VoltgateEvent {
  const text = { key: "core.event.sessionEnded", params: { consumer: "Wallbox", energy: 10 } };
  return { event: name, source: "core", ts: NOON, text, data };
}

/** Startet das Addon mit Settings und einem Kanal gegen einen Fake-Empfänger */
async function setup(
  type: string,
  config: (url: string) => SettingValues,
  settings = {},
  now = NOON,
) {
  const fake = await startFakeReceiver();
  fakes.push(fake);
  const clock = new FakeClock(now);
  const translate = (lang: string, text: { key: string; params?: unknown }) =>
    `${lang}:${text.key}${text.params ? ` ${JSON.stringify(text.params)}` : ""}`;
  const ctx = createTestAddonContext({
    clock,
    settings: { language: "de", ...settings },
    translate,
  });
  await addon.start?.(ctx);
  const device = createTestDeviceContext({ id: `${type}-1`, type, clock });
  const deviceType = addon.devices?.[type] as DeviceType;
  const handle = await deviceType.create(device, config(fake.url));
  handles.push(handle);
  await handle.start?.();
  return { fake, ctx, device, handle };
}

describe("notify: Formatierung pro Kanal", () => {
  it("ntfy: JSON mit Thema, Titel und Text an den Server, Token als Bearer", async () => {
    const { fake, ctx } = await setup("notify-ntfy", (url) => ({
      server: `${url}/`,
      topic: "voltgate",
      token: "tk",
    }));
    await ctx.deliver(event("session.ended"));
    expect(fake.requests).toHaveLength(1);
    const [request] = fake.requests;
    expect(request).toMatchObject({ method: "POST", path: "/" });
    expect(request?.headers.authorization).toBe("Bearer tk");
    expect(request?.body).toEqual({
      topic: "voltgate",
      title: "de:notify.title.sessionEnded",
      message: 'de:core.event.sessionEnded {"consumer":"Wallbox","energy":10}',
    });
  });

  it("telegram: sendMessage mit Chat-ID und Titel in der ersten Zeile", async () => {
    const { fake, ctx } = await setup(
      "notify-telegram",
      (url) => ({ botToken: "123:abc", chatId: "42", apiUrl: url }),
      { language: "en" },
    );
    await ctx.deliver(event("session.ended"));
    expect(fake.requests[0]).toMatchObject({
      method: "POST",
      path: "/bot123:abc/sendMessage",
      body: {
        chat_id: "42",
        text: 'en:notify.title.sessionEnded\nen:core.event.sessionEnded {"consumer":"Wallbox","energy":10}',
      },
    });
  });

  it("webhook: Methode, eigene Header und Body mit event, title, message, data", async () => {
    const { fake, ctx } = await setup("notify-webhook", (url) => ({
      url: `${url}/hook`,
      method: "PUT",
      headers: ["X-Token: geheim", "kaputt"],
    }));
    await ctx.deliver(event("session.ended", { consumer: "wallbox", energyWh: 10_000 }));
    expect(fake.requests[0]).toMatchObject({
      method: "PUT",
      path: "/hook",
      body: {
        event: "session.ended",
        title: "de:notify.title.sessionEnded",
        message: 'de:core.event.sessionEnded {"consumer":"Wallbox","energy":10}',
        data: { consumer: "wallbox", energyWh: 10_000 },
      },
    });
    expect(fake.requests[0]?.headers["x-token"]).toBe("geheim");
  });

  it("meldet einen Fehler des Empfängers am Kanal", async () => {
    const { fake, ctx, device } = await setup("notify-webhook", (url) => ({ url }));
    fake.status = 500;
    await ctx.deliver(event("session.ended"));
    expect(device.statuses.at(-1)?.state).toBe("error");
    expect(device.statuses.at(-1)?.message).toMatch(/HTTP 500/);
    expect(device.lines.some((line) => line.includes("notification failed"))).toBe(true);
  });

  it("Testnachricht in der eingestellten Sprache", async () => {
    const { fake, handle } = await setup("notify-webhook", (url) => ({ url }));
    expect(await handle.test?.()).toEqual({ ok: true, message: { key: "notify.test.sent" } });
    expect(fake.requests[0]?.body).toMatchObject({
      event: "notify.test",
      title: "de:notify.test.title",
      message: "de:notify.test.message",
    });
  });
});

describe("notify: Ereignisfilter und Ruhezeit", () => {
  it("sendet nur eingeschaltete Ereignisse (mit Standardwerten)", async () => {
    const { fake, ctx } = await setup("notify-webhook", (url) => ({
      url,
      sessionEnded: false,
      planMissed: true,
    }));
    await ctx.deliver(event("session.started"));
    await ctx.deliver(event("session.ended"));
    await ctx.deliver(event("hello-worker.other"));
    await ctx.deliver(event("strategy-plan.plan.missed"));
    await ctx.deliver(event("device.unreachable"));
    expect(fake.requests.map((r) => (r.body as { event: string }).event)).toEqual([
      "strategy-plan.plan.missed",
      "device.unreachable",
    ]);
    expect(wants({ otherEvents: true }, "hello-worker.other")).toBe(true);
  });

  it("verwirft Nachrichten in der Ruhezeit", async () => {
    const quiet = { quietFrom: "22:00", quietTo: "07:00" };
    const night = Date.parse("2026-01-10T23:30:00+01:00");
    const { fake, ctx } = await setup("notify-webhook", (url) => ({ url }), quiet, night);
    await ctx.deliver(event("session.ended"));
    expect(fake.requests).toEqual([]);
    expect(ctx.lines.some((line) => line.includes("quiet hours"))).toBe(true);
  });

  it("Ruhezeit über Mitternacht und ohne Angabe", () => {
    const at = (time: string) => Date.parse(`2026-01-10T${time}:00+01:00`);
    expect(isQuiet(at("23:00"), "22:00", "07:00", TZ)).toBe(true);
    expect(isQuiet(at("06:59"), "22:00", "07:00", TZ)).toBe(true);
    expect(isQuiet(at("07:00"), "22:00", "07:00", TZ)).toBe(false);
    expect(isQuiet(at("13:00"), "12:00", "14:00", TZ)).toBe(true);
    expect(isQuiet(at("13:00"), "", "", TZ)).toBe(false);
  });
});

describe("notify: Debug-Log", () => {
  const linesOf = (lines: string[], msg: string) =>
    lines.filter((line) => line.includes(`msg="${msg}"`));

  it("loggt nicht gewollte Ereignisse und gesendete Nachrichten je Kanal, nie Ziel oder Token", async () => {
    const { ctx, device } = await setup("notify-telegram", (url) => ({
      botToken: "123:abc",
      chatId: "4711",
      apiUrl: url,
      sessionStarted: false,
    }));
    await ctx.deliver(event("session.started"));
    await ctx.deliver(event("session.ended"));
    expect(linesOf(ctx.lines, "notification not wanted")).toEqual([
      'level=debug msg="notification not wanted" event=session.started',
    ]);
    expect(linesOf(device.lines, "notification sent")).toEqual([
      'level=debug msg="notification sent" event=session.ended channel=telegram ms=0',
    ]);
    const log = [...ctx.lines, ...device.lines].join("\n");
    for (const secret of ["123:abc", "4711", "Wallbox"]) expect(log).not.toContain(secret);
  });

  it("nennt beim Webhook nur den Kanaltyp, nicht Adresse oder Header", async () => {
    const { ctx, device } = await setup("notify-webhook", (url) => ({
      url: `${url}/hook-geheim`,
      headers: ["X-Token: geheim"],
    }));
    await ctx.deliver(event("session.ended"));
    expect(linesOf(device.lines, "notification sent")[0]).toContain(" channel=webhook ");
    expect([...ctx.lines, ...device.lines].join("\n")).not.toContain("geheim");
  });

  it("ntfy: weder Thema noch Token im Log", async () => {
    const { ctx, device } = await setup("notify-ntfy", (url) => ({
      server: `${url}/`,
      topic: "mein-thema",
      token: "tk-geheim",
    }));
    await ctx.deliver(event("session.ended"));
    expect(linesOf(device.lines, "notification sent")[0]).toContain(" channel=ntfy ");
    const log = [...ctx.lines, ...device.lines].join("\n");
    for (const secret of ["mein-thema", "tk-geheim"]) expect(log).not.toContain(secret);
  });
});
