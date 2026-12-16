// evcc-Import: Historie (15-Minuten-Energie, Tagesenergie) und Sitzungen aus einer hochgeladenen
// evcc.db übernehmen. Routen für die Seite: Zustand (Long-Poll), Vorschau, Import, Datei verwerfen.
import { defineAddon, HttpError, reply, type AddonContext } from "@voltgate/sdk/worker";
import { ImportJob } from "./job.js";
import type { Mapping } from "./types.js";

/** Längste Wartezeit eines Long-Polls auf `GET state?after=<version>` */
const WAIT_MS = 2000;

let job: ImportJob | undefined;

function current(): ImportJob {
  if (!job) throw new HttpError(503, "not-ready", "evcc-import is starting");
  return job;
}

/** `{ mapping: { <source>: <ziel> | null } }` */
function mappingOf(body: unknown): Mapping {
  const mapping = (body as { mapping?: unknown } | undefined)?.mapping;
  const valid =
    typeof mapping === "object" &&
    mapping !== null &&
    Object.values(mapping).every((value) => value === null || typeof value === "string");
  if (!valid)
    throw new HttpError(
      400,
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
  await created.restore();
  job = created;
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
  },
});
