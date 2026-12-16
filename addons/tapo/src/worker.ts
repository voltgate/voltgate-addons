// Tapo-Addon: Steckdosen über KLAP oder TPAP (automatisch erkannt); keine Discovery
import { defineAddon } from "@voltgate/sdk/worker";
import { protocolKey, tapoPlug } from "./devices.js";

export default defineAddon({
  devices: { "tapo-plug": tapoPlug },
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
