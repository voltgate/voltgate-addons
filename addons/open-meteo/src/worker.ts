// Open-Meteo: aktuelles Wetter am Standort des Hauses (`open-meteo-weather`, `weather@1`)
import { defineAddon, type DeviceType } from "@voltgate/sdk/worker";
import { weatherDevice, type WeatherConfig } from "./weather.js";

const weather: DeviceType<WeatherConfig> = {
  create: (ctx, config) => weatherDevice(ctx, config),
};

export default defineAddon({
  devices: { "open-meteo-weather": weather },
});
