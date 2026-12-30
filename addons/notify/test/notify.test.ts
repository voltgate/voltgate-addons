import { createTestAddonContext, createTestDeviceContext, FakeClock } from "@voltgate/sdk/testing";
import type { DeviceHandle, DeviceType, SettingValues, VoltgateEvent } from "@voltgate/sdk/worker";
import { afterEach, describe, expect, it } from "vitest";
import { accepts, classify, isQuiet, titleKey } from "../src/filter.js";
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

/** Meldung eines Geräts, die der Core zustellen lässt (`notify: true`) */
function event(name: string, data: Record<string, unknown> = {}): VoltgateEvent {
  return { ...general(name, data), notify: true };
}

/** Ereignis ohne `notify`: darüber entscheidet die Addon-Seite */
function general(name: string, data: Record<string, unknown> = {}): VoltgateEvent {
  const text = { key: "core.event.consumerFinished", params: { consumer: "Wallbox", energy: 10 } };
  return { event: name, source: "core", ts: NOON, text, data };
}

const namesOf = (fake: FakeReceiver) =>
  fake.requests.map((r) => (r.body as { event: string }).event);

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

/** Weiterer Webhook-Kanal am laufenden Addon mit eigenem Empfänger */
async function addChannel(
  { ctx }: Awaited<ReturnType<typeof setup>>,
  id: string,
  config: (url: string) => SettingValues,
) {
  const fake = await startFakeReceiver();
  fakes.push(fake);
  const device = createTestDeviceContext({ id, type: "notify-webhook", clock: ctx.clock });
  const deviceType = addon.devices?.["notify-webhook"] as DeviceType;
  const handle = await deviceType.create(device, config(fake.url));
  handles.push(handle);
  await handle.start?.();
  return { fake, device, handle };
}

describe("notify: Formatierung pro Kanal", () => {
  it("ntfy: JSON mit Thema, Titel und Text an den Server, Token als Bearer", async () => {
    const { fake, ctx } = await setup("notify-ntfy", (url) => ({
      server: `${url}/`,
      topic: "voltgate",
      token: "tk",
    }));
    await ctx.deliver(event("consumer.finished"));
    expect(fake.requests).toHaveLength(1);
    const [request] = fake.requests;
    expect(request).toMatchObject({ method: "POST", path: "/" });
    expect(request?.headers.authorization).toBe("Bearer tk");
    expect(request?.body).toEqual({
      topic: "voltgate",
      title: "de:notify.title.finished",
      message: 'de:core.event.consumerFinished {"consumer":"Wallbox","energy":10}',
    });
  });

  it("telegram: sendMessage mit Chat-ID und Titel in der ersten Zeile", async () => {
    const { fake, ctx } = await setup(
      "notify-telegram",
      (url) => ({ botToken: "123:abc", chatId: "42", apiUrl: url }),
      { language: "en" },
    );
    await ctx.deliver(event("consumer.finished"));
    expect(fake.requests[0]).toMatchObject({
      method: "POST",
      path: "/bot123:abc/sendMessage",
      body: {
        chat_id: "42",
        text: 'en:notify.title.finished\nen:core.event.consumerFinished {"consumer":"Wallbox","energy":10}',
      },
    });
  });

  it("webhook: Methode, eigene Header und Body mit event, title, message, data", async () => {
    const { fake, ctx } = await setup("notify-webhook", (url) => ({
      url: `${url}/hook`,
      method: "PUT",
      headers: ["X-Token: geheim", "kaputt"],
    }));
    await ctx.deliver(event("consumer.finished", { consumer: "wallbox", energyWh: 10_000 }));
    expect(fake.requests[0]).toMatchObject({
      method: "PUT",
      path: "/hook",
      body: {
        event: "consumer.finished",
        title: "de:notify.title.finished",
        message: 'de:core.event.consumerFinished {"consumer":"Wallbox","energy":10}',
        data: { consumer: "wallbox", energyWh: 10_000 },
      },
    });
    expect(fake.requests[0]?.headers["x-token"]).toBe("geheim");
  });

  it("meldet einen Fehler des Empfängers am Kanal", async () => {
    const { fake, ctx, device } = await setup("notify-webhook", (url) => ({ url }));
    fake.status = 500;
    await ctx.deliver(event("consumer.finished"));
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

describe("notify: Einordnung", () => {
  it("Meldungen der Geräte entscheidet der Core, allgemeine die Addon-Seite", () => {
    expect(classify(event("consumer.finished"), {})).toBe("device");
    expect(classify({ event: "session.ended", notify: false }, { otherEvents: true })).toBeNull();
    for (const [name, toggle] of [
      ["control.paused", "controlPaused"],
      ["update.available", "updateAvailable"],
      ["addon.failed", "addonFailed"],
    ] as const) {
      expect(classify(general(name), {}), name).toBe("general");
      expect(classify(general(name), { [toggle]: false }), name).toBeNull();
    }
    expect(classify(general("hello-worker.other"), {})).toBeNull();
    expect(classify(general("hello-worker.other"), { otherEvents: true })).toBe("general");
  });

  it("je Kanal zwei Schalter, ab Werk an", () => {
    expect([accepts({}, "device"), accepts({}, "general")]).toEqual([true, true]);
    const config = { deviceMessages: false, generalMessages: true };
    expect([accepts(config, "device"), accepts(config, "general")]).toEqual([false, true]);
  });

  it("Titel je Ereignis", () => {
    expect(titleKey("consumer.started")).toBe("notify.title.started");
    expect(titleKey("consumer.finished")).toBe("notify.title.finished");
    expect(titleKey("addon.failed")).toBe("notify.title.addonFailed");
    expect(titleKey("hello-worker.other")).toBe("notify.title.otherEvents");
  });

  it("sendet nach `notify` und den Schaltern der Addon-Seite", async () => {
    const { fake, ctx } = await setup("notify-webhook", (url) => ({ url }), {
      controlPaused: false,
    });
    await ctx.deliver({ ...event("session.ended"), notify: false });
    await ctx.deliver(event("consumer.finished"));
    await ctx.deliver(general("control.paused"));
    await ctx.deliver(general("hello-worker.other"));
    await ctx.deliver(general("addon.failed"));
    expect(namesOf(fake)).toEqual(["consumer.finished", "addon.failed"]);
  });

  it("ein Kanal nur für Geräte bekommt keine allgemeinen Meldungen und umgekehrt", async () => {
    const devices = await setup("notify-webhook", (url) => ({ url, generalMessages: false }));
    const others = await addChannel(devices, "general", (url) => ({ url, deviceMessages: false }));
    await devices.ctx.deliver(event("consumer.finished"));
    await devices.ctx.deliver(general("update.available"));
    expect(namesOf(devices.fake)).toEqual(["consumer.finished"]);
    expect(namesOf(others.fake)).toEqual(["update.available"]);
  });

  it("den Ausfall eines Kanals melden nur die anderen", async () => {
    const first = await setup("notify-webhook", (url) => ({ url }));
    const second = await addChannel(first, "second", (url) => ({ url }));
    await first.ctx.deliver(event("device.unreachable", { device: "notify-webhook-1" }));
    expect([namesOf(first.fake), namesOf(second.fake)]).toEqual([[], ["device.unreachable"]]);
  });
});

describe("notify: Kanäle für den Core", () => {
  it("meldet nach dem Start und bei jeder Änderung, wie viele Kanäle Meldungen der Geräte annehmen", async () => {
    const first = await setup("notify-webhook", (url) => ({ url }));
    await addChannel(first, "general", (url) => ({ url, deviceMessages: false }));
    const last = await addChannel(first, "second", (url) => ({ url }));
    expect(first.ctx.reportedChannels).toEqual([0, 1, 1, 2]);
    await last.handle.stop?.();
    expect(first.ctx.reportedChannels.at(-1)).toBe(1);
  });
});

describe("notify: Ruhezeit", () => {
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
    }));
    await ctx.deliver({ ...event("consumer.started"), notify: false });
    await ctx.deliver(event("consumer.finished"));
    expect(linesOf(ctx.lines, "notification not wanted")).toEqual([
      'level=debug msg="notification not wanted" event=consumer.started',
    ]);
    expect(linesOf(device.lines, "notification sent")).toEqual([
      'level=debug msg="notification sent" event=consumer.finished channel=telegram ms=0',
    ]);
    const log = [...ctx.lines, ...device.lines].join("\n");
    for (const secret of ["123:abc", "4711", "Wallbox"]) expect(log).not.toContain(secret);
  });

  it("nennt beim Webhook nur den Kanaltyp, nicht Adresse oder Header", async () => {
    const { ctx, device } = await setup("notify-webhook", (url) => ({
      url: `${url}/hook-geheim`,
      headers: ["X-Token: geheim"],
    }));
    await ctx.deliver(event("consumer.finished"));
    expect(linesOf(device.lines, "notification sent")[0]).toContain(" channel=webhook ");
    expect([...ctx.lines, ...device.lines].join("\n")).not.toContain("geheim");
  });

  it("ntfy: weder Thema noch Token im Log", async () => {
    const { ctx, device } = await setup("notify-ntfy", (url) => ({
      server: `${url}/`,
      topic: "mein-thema",
      token: "tk-geheim",
    }));
    await ctx.deliver(event("consumer.finished"));
    expect(linesOf(device.lines, "notification sent")[0]).toContain(" channel=ntfy ");
    const log = [...ctx.lines, ...device.lines].join("\n");
    for (const secret of ["mein-thema", "tk-geheim"]) expect(log).not.toContain(secret);
  });
});
