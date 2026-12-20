// Tapo-Addon: Steckdosen über KLAP oder TPAP (automatisch erkannt); Discovery über den UDP-Probe der
// Tapo-App (`discover.scan`, TDP auf Port 20002)
import { defineAddon } from "@voltgate/sdk/worker";
import { protocolKey, tapoPlug } from "./devices.js";
import { scan } from "./discover.js";

export default defineAddon({
  devices: { "tapo-plug": tapoPlug },
  discover: { scan },
  routes: {
    /** Erkanntes Protokoll eines Geräts für die Detailansicht (`null`: noch keine Anmeldung) */
    "GET /protocol/:device": {
      scope: "read",
      handler: async (request, ctx) => ({
        protocol: (await ctx.kv.get<string>(protocolKey(request.params.device ?? ""))) ?? null,
      }),
    },
  },
});
