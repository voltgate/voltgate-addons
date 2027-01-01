// `ProgressStore` mit vorbelegtem KV: Stand nach einem Neustart, unbekannte Werte
import { createTestAddonContext } from "@voltgate/sdk/testing";
import { describe, expect, it } from "vitest";
import { ProgressStore } from "../src/progress.js";

async function restored(stored?: unknown) {
  const ctx = createTestAddonContext();
  if (stored !== undefined) ctx.kvData.set("progress", stored);
  const store = new ProgressStore(ctx);
  await store.restore();
  return { ctx, store };
}

describe("ProgressStore", () => {
  it("beginnt mit dem Paket und ohne Bestätigung", async () => {
    const { ctx, store } = await restored();
    expect(store.info()).toEqual({ install: "package", confirmed: {}, now: ctx.clock.now() });
  });

  it("kennt den Stand nach einem Neustart", async () => {
    const { ctx, store } = await restored();
    await store.change({ install: "docker" });
    await store.change({ step: "stopped", done: true });
    const again = await restored(ctx.kvData.get("progress"));
    const { now, ...progress } = again.store.info();
    expect(progress).toEqual({ install: "docker", confirmed: { stopped: now } });
  });

  it("baut gleichzeitige Änderungen aufeinander auf", async () => {
    const { store } = await restored();
    await Promise.all([
      store.change({ step: "stopped", done: true }),
      store.change({ step: "port", done: true }),
    ]);
    expect(Object.keys(store.info().confirmed)).toEqual(["stopped", "port"]);
  });

  it("verwirft unbekannte Werte aus dem KV", async () => {
    const confirmed = { stopped: 5, port: "gestern", launched: 7 };
    const { store } = await restored({ install: "snap", confirmed });
    expect(store.info()).toMatchObject({ install: "package", confirmed: { stopped: 5 } });
    for (const broken of [null, "x", 3, { confirmed: null }])
      expect((await restored(broken)).store.info()).toMatchObject({ confirmed: {} });
  });
});
