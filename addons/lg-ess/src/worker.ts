// LG-ESS-Addon: Home 8/10 und Home 15 (PV, Batterie mit Steuerung) und Netzzähler, mDNS `_pmsctrl._tcp`
import { defineAddon } from "@voltgate/sdk/worker";
import { essDevice, essGrid } from "./devices.js";
import { identify } from "./discover.js";

export default defineAddon({
  devices: {
    "lg-ess-home-8-10": essDevice("home-8-10"),
    "lg-ess-home-15": essDevice("home-15"),
    "lg-ess-grid": essGrid,
  },
  discover: { identify },
});
