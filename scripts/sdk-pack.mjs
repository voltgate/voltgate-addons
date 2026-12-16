#!/usr/bin/env node
// Holt @voltgate/sdk, @voltgate/cli und @voltgate/ui als Tarballs aus dem Core-Repo nach vendor/ (bis die
// Pakete auf npm liegen, Plan 3): `pack-packages.mjs` in ../voltgate packt sie wie für npm, danach
// installiert npm genau diese Tarballs, damit package.json und die Prüfsummen in package-lock.json auch
// bei gleicher Version stimmen.
// Vorher in ../voltgate: npm run build
// Aufruf: node scripts/sdk-pack.mjs [--core ../voltgate]
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const ROOT = resolve(import.meta.dirname, "..");
const VENDOR = join(ROOT, "vendor");
const PACKAGES = ["sdk", "cli", "ui"];

const { values } = parseArgs({
  options: { core: { type: "string", default: resolve(ROOT, "../voltgate") } },
});

/** Packt im Core-Repo nach vendor/.pack und liefert die Dateinamen der Tarballs je Paketname */
function pack(core) {
  const script = join(core, "scripts/pack-packages.mjs");
  if (!existsSync(script)) throw new Error(`${script} fehlt (Core-Repo unter --core?)`);
  const out = join(VENDOR, ".pack");
  const args = [script, "--only", PACKAGES.join(","), "--out", out];
  const lines = execFileSync(process.execPath, args, { cwd: core, encoding: "utf8" });
  // Ausgabe je Paket: `@voltgate/sdk: <pfad>/voltgate-sdk-0.2.0.tgz (165 Dateien)`
  return Object.fromEntries(
    [...lines.matchAll(/^(@voltgate\/[a-z-]+): (\S+\.tgz)/gm)].map((m) => [m[1], m[2]]),
  );
}

/** Ersetzt die alten Tarballs in vendor/ durch die neuen */
async function replaceTarballs(packed) {
  for (const file of await readdir(VENDOR)) {
    if (file.endsWith(".tgz")) await rm(join(VENDOR, file));
  }
  const names = {};
  for (const [name, path] of Object.entries(packed)) {
    names[name] = path.split("/").at(-1);
    await rename(path, join(VENDOR, names[name]));
  }
  await rm(join(VENDOR, ".pack"), { recursive: true, force: true });
  return names;
}

/**
 * Installiert die Tarballs neu als devDependencies (`file:vendor/<tarball>`); ohne das Entfernen bliebe
 * bei gleicher Version die alte Prüfsumme in package-lock.json stehen
 */
function install(names) {
  const npm = (args) =>
    execFileSync("npm", [...args, "--no-audit", "--no-fund"], { cwd: ROOT, stdio: "inherit" });
  npm(["uninstall", ...Object.keys(names)]);
  npm([
    "install",
    "--save-dev",
    ...Object.entries(names).map(([name, file]) => `${name}@file:vendor/${file}`),
  ]);
}

try {
  await mkdir(VENDOR, { recursive: true });
  const packed = pack(resolve(values.core));
  if (Object.keys(packed).length !== PACKAGES.length) throw new Error("Nicht alle Pakete gepackt");
  const names = await replaceTarballs(packed);
  install(names);
  process.stdout.write(`vendor/: ${Object.values(names).join(", ")}\n`);
} catch (err) {
  process.stderr.write(`sdk-pack fehlgeschlagen: ${err instanceof Error ? err.message : err}\n`);
  process.exitCode = 1;
}
