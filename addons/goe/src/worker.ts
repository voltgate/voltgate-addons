// go-e-Addon: Wallbox `goe-charger` über die lokale HTTP-API v2
import { defineAddon } from "@voltgate/sdk/worker";
import { goeCharger } from "./devices.js";

export default defineAddon({
  devices: { "goe-charger": goeCharger },
});
