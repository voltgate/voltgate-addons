// go-e-Addon: Wallbox `goe-charger` über die lokale HTTP-API v2, Discovery über mDNS
// `_go-e_go-eCharger._tcp` (aus den TXT-Einträgen)
import { defineAddon } from "@voltgate/sdk/worker";
import { goeCharger } from "./devices.js";
import { identify } from "./discover.js";

export default defineAddon({
  devices: { "goe-charger": goeCharger },
  discover: { identify },
});
