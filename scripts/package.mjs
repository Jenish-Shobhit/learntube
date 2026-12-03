#!/usr/bin/env node
// Build the extension package into dist/ from the file set the manifest names:
//
//   dist/unpacked/               the files, ready for "Load unpacked"
//   dist/learntube-<version>.zip the same files zipped
//
// It then reads the zip back and fails unless it holds exactly that set. The
// release zip in the repo root (UPDATE.md, step 3) is left alone.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { ROOT, readManifest, stage } from "./lib/extension.mjs";

const manifest = readManifest();
const dist = path.join(ROOT, "dist");
const unpacked = path.join(dist, "unpacked");
const zipName = `learntube-${manifest.version}.zip`;
const zipPath = path.join(dist, zipName);

rmSync(unpacked, { recursive: true, force: true });
rmSync(zipPath, { force: true });
mkdirSync(unpacked, { recursive: true });

const files = stage(unpacked, manifest);
// -X leaves out extra file attributes (uid/gid, macOS metadata).
execFileSync("zip", ["-X", "-q", zipPath, ...files], { cwd: unpacked, stdio: "inherit" });

const inZip = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8" })
  .split("\n")
  .filter((name) => name && !name.endsWith("/"))
  .sort();
const missing = files.filter((f) => !inZip.includes(f));
const extra = inZip.filter((f) => !files.includes(f));
if (missing.length || extra.length) {
  for (const f of missing) console.error(`missing from the zip: ${f}`);
  for (const f of extra) console.error(`unexpected in the zip: ${f}`);
  process.exit(1);
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
for (const f of files) console.log(`  ${f.padEnd(28)} ${kb(statSync(path.join(unpacked, f)).size).padStart(10)}`);
const zip = readFileSync(zipPath);
console.log(`\n${path.relative(ROOT, zipPath)}: ${files.length} files, ${kb(zip.length)}`);
console.log(`sha256 ${createHash("sha256").update(zip).digest("hex")}`);

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `version=${manifest.version}\nzip=dist/${zipName}\n`);
}
