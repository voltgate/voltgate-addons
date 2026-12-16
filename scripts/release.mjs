#!/usr/bin/env node
// Addons für den Katalog: `releaseAddons` aus @voltgate/cli packt jedes Addon, dessen Version noch nicht im
// Katalog steht, nach dist/addons/<id>-<version>.zip und schreibt bzw. ergänzt
// ../voltgate-catalog/addons/<id>.yaml (Vorabversionen im Kanal beta). Danach je Addon das Release
// `<id>-v<version>` mit der ZIP anlegen (Befehl steht in der Ausgabe) und im Katalog-Repo committen.
// Aufruf: node scripts/release.mjs [--catalog ../voltgate-catalog] [--out dist/addons] [--only id,id]
import { describeReleases, releaseAddons } from "@voltgate/cli";
import { ADDONS_REPOSITORY_URL } from "@voltgate/sdk/internal";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

const ROOT = resolve(import.meta.dirname, "..");

const { values } = parseArgs({
  options: {
    catalog: { type: "string", default: resolve(ROOT, "../voltgate-catalog") },
    out: { type: "string", default: resolve(ROOT, "dist/addons") },
    only: { type: "string" },
  },
});

async function main() {
  const results = await releaseAddons({
    ...{ addonsDir: resolve(ROOT, "addons"), catalog: values.catalog, out: values.out },
    baseUrl: `${ADDONS_REPOSITORY_URL}/releases/download`,
    homepage: `${ADDONS_REPOSITORY_URL}/tree/main/addons/{id}`,
    ...{ license: resolve(ROOT, "LICENSE"), tier: "official" },
    ...(values.only && { only: values.only.split(",") }),
  });
  process.stdout.write(`${describeReleases(results, values.catalog)}\n`);
}

try {
  await main();
} catch (err) {
  process.stderr.write(`release fehlgeschlagen: ${err instanceof Error ? err.message : err}\n`);
  process.exitCode = 1;
}
