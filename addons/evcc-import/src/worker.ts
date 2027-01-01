// Umstieg von evcc: Historie (15-Minuten-Energie, Tagesenergie) und Sitzungen aus einer hochgeladenen
// evcc.db übernehmen und den Fortschritt des Umstiegs merken. Routen für die Seite: Import mit Zustand
// (Long-Poll), Vorschau und Verwerfen der Datei, dazu Bestätigungen lesen, setzen und zurücksetzen.
import { defineAddon, HttpError, reply, type AddonContext } from "@voltgate/sdk/worker";
import { ImportJob } from "./job.js";
import { ProgressStore } from "./progress.js";
import type { Mapping } from "./types.js";

/** Längste Wartezeit eines Long-Polls auf `GET state?after=<version>` */
const WAIT_MS = 2000;

interface Services {
  job: ImportJob;
  progress: ProgressStore;
}

let services: Services | undefined;

function ready(): Services {
  if (!services) throw new HttpError(503, "not-ready", "evcc-import is starting");
  return services;
}

const current = () => ready().job;

/** `{ mapping: { <source>: <ziel> | null } }` */
function mappingOf(body: unknown): Mapping {
  const mapping = (body as { mapping?: unknown } | undefined)?.mapping;
  const valid =
    typeof mapping === "object" &&
    mapping !== null &&
    Object.values(mapping).every((value) => value === null || typeof value === "string");
  if (!valid)
    throw new HttpError(
      422,
      "invalid-mapping",
      "Body needs { mapping: { source: target | null } }",
    );
  return mapping as Mapping;
}

async function start(ctx: AddonContext): Promise<void> {
  const created = new ImportJob(ctx);
  ctx.onUpload((file) => {
    created
      .accept(file)
      .catch((err: unknown) => ctx.logger.error("upload failed", { error: String(err) }));
  });
  const progress = new ProgressStore(ctx);
  await Promise.all([created.restore(), progress.restore()]);
  services = { job: created, progress };
}

export default defineAddon({
  start,
  routes: {
    "GET /state": {
      scope: "admin",
      handler: (request) => {
        const after = Number(request.query.after);
        return Number.isFinite(after) ? current().wait(after, WAIT_MS) : current().snapshot();
      },
    },
    "POST /preview": {
      scope: "admin",
      handler: (request) => current().preview(mappingOf(request.body)),
    },
    "POST /import": {
      scope: "admin",
      handler: (request) => reply(202, current().start(mappingOf(request.body))),
    },
    "DELETE /file": { scope: "admin", handler: () => current().clear() },
    "GET /progress": { scope: "admin", handler: () => ready().progress.info() },
    "PUT /progress": {
      scope: "admin",
      handler: (request) => ready().progress.change(request.body),
    },
    "POST /progress/reset": {
      scope: "admin",
      handler: (request) => ready().progress.reset(request.body),
    },
  },
});
