#!/usr/bin/env node
// Holt @voltgate/sdk, @voltgate/cli und @voltgate/ui als Tarballs aus dem Core-Repo nach vendor/ (bis die
// Pakete auf npm liegen, Plan 3): `pack-packages.mjs` in ../voltgate packt sie wie für npm. Die Tarballs
// heißen fest `vendor/voltgate-{sdk,cli,ui}.tgz`, damit package.json bei jeder Core-Version gleich bleibt;
// `npm install` mit genau diesen Dateien erneuert node_modules und die Prüfsummen in package-lock.json.
// Vorher in ../voltgate: npm run build
// Aufruf: node scripts/sdk-pack.mjs [--core ../voltgate]
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const ROOT = resolve(import.meta.dirname, "..");
const VENDOR = join(ROOT, "vendor");
const PACK_DIR = join(VENDOR, ".pack");
const PACKAGES = ["sdk", "cli", "ui"];

const { values } = parseArgs({
  options: { core: { type: "string", default: resolve(ROOT, "../voltgate") } },
});

/**
 * Packt im Core-Repo nach vendor/.pack und liefert je Paket Pfad und Version; Ausgabe je Paket:
 * `@voltgate/sdk: <pfad>/voltgate-sdk-0.2.0.tgz (165 Dateien)`
 */
function pack(core) {
  const script = join(core, "scripts/pack-packages.mjs");
  if (!existsSync(script)) throw new Error(`${script} fehlt (Core-Repo unter --core?)`);
  const args = [script, "--only", PACKAGES.join(","), "--out", PACK_DIR];
  const lines = execFileSync(process.execPath, args, { cwd: core, encoding: "utf8" });
  const pattern = /^@voltgate\/([a-z-]+): (\S+-(\d+\.\d+\.\d+\S*)\.tgz)/gm;
  return [...lines.matchAll(pattern)].map((m) => ({ id: m[1], path: m[2], version: m[3] }));
}

/** Legt die Tarballs unter festem Namen nach vendor/ und entfernt ältere mit Versionsnummer */
async function moveTarballs(packed) {
  const fixed = packed.map(({ id }) => `voltgate-${id}.tgz`);
  for (const file of await readdir(VENDOR)) {
    if (file.endsWith(".tgz") && !fixed.includes(file)) await rm(join(VENDOR, file));
  }
  for (const { id, path } of packed) await rename(path, join(VENDOR, `voltgate-${id}.tgz`));
}

/** Installiert die Tarballs als devDependencies; npm übernimmt neuen Inhalt auch bei gleichem Namen */
function install(packed) {
  const specs = packed.map(({ id }) => `@voltgate/${id}@file:vendor/voltgate-${id}.tgz`);
  const args = ["install", "--save-dev", "--no-audit", "--no-fund", ...specs];
  execFileSync("npm", args, { cwd: ROOT, stdio: "inherit" });
}

try {
  await mkdir(VENDOR, { recursive: true });
  const packed = pack(resolve(values.core));
  if (packed.length !== PACKAGES.length) throw new Error("Nicht alle Pakete gepackt");
  await moveTarballs(packed);
  install(packed);
  // Dateien aus Tarballs haben ein altes Datum: `tsc -b` hielte seinen Zwischenstand für aktuell
  await rm(join(ROOT, "node_modules/.tsbuild"), { recursive: true, force: true });
  const summary = packed.map(({ id, version }) => `@voltgate/${id} ${version}`).join(", ");
  process.stdout.write(`vendor/: ${summary}\n`);
} catch (err) {
  process.stderr.write(`sdk-pack fehlgeschlagen: ${err instanceof Error ? err.message : err}\n`);
  process.exitCode = 1;
} finally {
  await rm(PACK_DIR, { recursive: true, force: true });
}
