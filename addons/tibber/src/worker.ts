// Tibber-Addon: Tarif (`tibber-tariff`) und Netzzähler Pulse über die Cloud oder lokal
import { defineAddon, type DeviceType } from "@voltgate/sdk/worker";
import {
  pulseCloudDevice,
  pulseLocalDevice,
  type PulseCloudConfig,
  type PulseLocalConfig,
} from "./pulse.js";
import { tariffDevice, type TariffConfig } from "./tariff.js";

const tariff: DeviceType<TariffConfig> = { create: tariffDevice };
const pulseCloud: DeviceType<PulseCloudConfig> = { create: pulseCloudDevice };
const pulseLocal: DeviceType<PulseLocalConfig> = { create: pulseLocalDevice };

export default defineAddon({
  devices: {
    "tibber-tariff": tariff,
    "tibber-pulse-cloud": pulseCloud,
    "tibber-pulse-local": pulseLocal,
  },
});
