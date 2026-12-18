// Shelly-Addon: ein Typ `shelly` für Steckdosen, Relais und Zähler, Gen1 und Gen2+, mDNS-Discovery
import { defineAddon } from "@voltgate/sdk/worker";
import { shelly } from "./devices.js";
import { identify } from "./discover.js";

export default defineAddon({
  devices: { shelly },
  discover: { identify },
});
