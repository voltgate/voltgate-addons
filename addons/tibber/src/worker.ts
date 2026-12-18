// Tibber-Addon: Tarif (`tibber-tariff`) und Netzzähler Pulse (`tibber-pulse`, Bridge oder Cloud)
import { defineAddon, type DeviceType } from "@voltgate/sdk/worker";
import { tibberPulse } from "./pulse.js";
import { tariffDevice, type TariffConfig } from "./tariff.js";

const tariff: DeviceType<TariffConfig> = { create: tariffDevice };

export default defineAddon({
  devices: {
    "tibber-tariff": tariff,
    "tibber-pulse": tibberPulse,
  },
});
