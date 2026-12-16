// Forecast.Solar: PV-Prognose pro Dachfläche (`forecast-solar-plane`). Ein gemeinsamer Scheduler
// verteilt die Abfragen aller Flächen, weil das Ratelimit pro IP gilt.
import { defineAddon, type DeviceType } from "@voltgate/sdk/worker";
import { planeDevice, type PlaneConfig } from "./plane.js";
import { RequestScheduler } from "./scheduler.js";

let scheduler: RequestScheduler | null = null;

function current(): RequestScheduler {
  if (!scheduler) throw new Error("forecast-solar not started");
  return scheduler;
}

const plane: DeviceType<PlaneConfig> = {
  create: (ctx, config) => planeDevice(ctx, config, current),
};

export default defineAddon({
  start(ctx) {
    scheduler = new RequestScheduler(ctx.clock, ctx.logger);
  },
  stop() {
    scheduler?.stop();
    scheduler = null;
  },
  devices: { "forecast-solar-plane": plane },
});
