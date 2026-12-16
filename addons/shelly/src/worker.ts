// Shelly-Addon: Schalter (`shelly`) und Zähler (`shelly-meter`), Gen1 und Gen2+, mDNS-Discovery
import { defineAddon } from "@voltgate/sdk/worker";
import { shellyMeter, shellySwitch } from "./devices.js";
import { identify } from "./discover.js";

export default defineAddon({
  devices: { shelly: shellySwitch, "shelly-meter": shellyMeter },
  discover: { identify },
});
