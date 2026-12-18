// LG-ESS-Addon: ESS (Home 8/10 und Home 15: PV, Batterie mit Steuerung) und Netzzähler, mDNS `_pmsctrl._tcp`
import { defineAddon } from "@voltgate/sdk/worker";
import { essDevice, essGrid } from "./devices.js";
import { identify } from "./discover.js";

export default defineAddon({
  devices: {
    "lg-ess": essDevice,
    "lg-ess-grid": essGrid,
  },
  discover: { identify },
});
