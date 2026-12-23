#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { COMMENT_MESSAGE, htmlComments } from "./lib/comments.mjs";
import { DUPLICATED_FILES, duplicatedHelperProblems } from "./lib/duplicated-helpers.mjs";
import {
  ROOT,
  exists,
  htmlPages,
  htmlRefs,
  manifestRefs,
  readText,
  shippedFiles,
} from "./lib/extension.mjs";

const ALLOWED_PERMISSIONS = ["storage"];
const ALLOWED_HOSTS = ["https://www.youtube.com/*"];

const errors = [];
const warnings = [];
const inActions = !!process.env.GITHUB_ACTIONS;
function report(list, level, message, file, line) {
  list.push({ message, file, line });
  if (inActions) {
    const where = file ? ` file=${file}${line ? `,line=${line}` : ""}` : "";
    console.log(`::${level}${where}::${message.replace(/\r?\n/g, " ")}`);
  }
}
const fail = (message, file, line) => report(errors, "error", message, file, line);
const warn = (message, file, line) => report(warnings, "warning", message, file, line);

let manifest = null;
try {
  manifest = JSON.parse(readText("manifest.json"));
} catch (e) {
  fail(`manifest.json is not valid JSON: ${e.message}`, "manifest.json");
}

function parseVersion(v) {
  if (typeof v !== "string" || !/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(v)) return null;
  const parts = v.split(".").map(Number);
  if (parts.some((n) => n > 65535) || parts.every((n) => n === 0)) return null;
  return parts;
}
function compareVersions(a, b) {
  for (let i = 0; i < 4; i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

function checkVersionAgainst(base) {
  const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const version = parseVersion(manifest.version);
  if (!version) return;
  let baseVersion;
  let changed;
  try {
    baseVersion = JSON.parse(git("show", `${base}:manifest.json`)).version;
    const shipped = new Set(shippedFiles(manifest));
    changed = git("diff", "--name-only", "--no-renames", base, "HEAD").split("\n").filter((f) => shipped.has(f));
  } catch (e) {
    fail(`couldn't compare the version with ${base}: ${String(e.message).split("\n")[0]}`, "manifest.json");
    return;
  }
  const baseParts = parseVersion(baseVersion);
  if (!baseParts) {
    fail(`the version in ${base}, ${JSON.stringify(baseVersion)}, is not a Chrome version, so this one can't be compared with it`, "manifest.json");
    return;
  }
  const order = compareVersions(version, baseParts);
  if (order < 0) {
    fail(`manifest version went down: ${baseVersion} -> ${manifest.version}. The Web Store rejects an upload that isn't higher than the live one.`, "manifest.json");
  } else if (order === 0 && changed.length) {
    fail(
      `files that ship changed (${changed.join(", ")}) but the version is still ${manifest.version}. Raise "version" in manifest.json (UPDATE.md, step 2).`,
      "manifest.json"
    );
  } else {
    console.log(`Version: ${baseVersion} -> ${manifest.version}; files that ship and changed: ${changed.join(", ") || "none"}`);
  }
}

if (manifest) {
  if (manifest.manifest_version !== 3) {
    fail(`manifest_version must be 3 (found ${JSON.stringify(manifest.manifest_version)})`, "manifest.json");
  }
  if (typeof manifest.name !== "string" || !manifest.name.trim()) {
    fail("manifest name is missing", "manifest.json");
  } else if (manifest.name.length > 75) {
    fail(`manifest name is ${manifest.name.length} characters; the limit is 75`, "manifest.json");
  }
  if (typeof manifest.description !== "string" || !manifest.description.trim()) {
    fail("manifest description is missing", "manifest.json");
  } else if (manifest.description.length > 132) {
    fail(
      `manifest description is ${manifest.description.length} characters; the Web Store limit is 132 (UPDATE.md, step 5)`,
      "manifest.json"
    );
  }
  if (!parseVersion(manifest.version)) {
    fail(
      `manifest version ${JSON.stringify(manifest.version)} is not a Chrome version: one to four dot-separated integers, each 0-65535, no leading zeros`,
      "manifest.json"
    );
  }

  const privacy = exists("PRIVACY.md") ? readText("PRIVACY.md") : "";
  const how =
    "If this is intended, add it to the allow-list at the top of scripts/check-extension.mjs and explain it under \"Permissions\" in PRIVACY.md in the same pull request.";
  const permissions = [...(manifest.permissions || []), ...(manifest.optional_permissions || [])];
  for (const p of permissions) {
    if (!ALLOWED_PERMISSIONS.includes(p)) fail(`manifest asks for a new permission: "${p}". ${how}`, "manifest.json");
    else if (!privacy.includes(`\`${p}\``)) {
      fail(`PRIVACY.md does not explain the "${p}" permission (expected \`${p}\` under "Permissions")`, "PRIVACY.md");
    }
  }
  const hosts = [
    ...(manifest.host_permissions || []),
    ...(manifest.optional_host_permissions || []),
    ...(manifest.content_scripts || []).flatMap((cs) => cs.matches || []),
    ...((manifest.externally_connectable && manifest.externally_connectable.matches) || []),
  ];
  for (const h of new Set(hosts)) {
    if (!ALLOWED_HOSTS.includes(h)) fail(`manifest reaches a new host pattern: "${h}". ${how}`, "manifest.json");
    else if (!privacy.includes(`\`${h}\``)) {
      fail(`PRIVACY.md does not explain host access to ${h} (expected \`${h}\` under "Permissions")`, "PRIVACY.md");
    }
  }

  for (const { file, from } of manifestRefs(manifest)) {
    if (!exists(file)) fail(`manifest ${from} names "${file}", which does not exist`, "manifest.json");
  }

  const iconMaps = [
    ["icons", manifest.icons],
    ["action.default_icon", manifest.action && manifest.action.default_icon],
  ];
  for (const [from, map] of iconMaps) {
    if (!map || typeof map !== "object") continue;
    for (const [size, file] of Object.entries(map)) {
      if (!exists(file)) continue;
      const buf = readFileSync(path.join(ROOT, file));
      const isPng =
        buf.length >= 24 &&
        buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) &&
        buf.toString("latin1", 12, 16) === "IHDR";
      if (!isPng) {
        fail(`${from}["${size}"]: ${file} is not a PNG`, file);
        continue;
      }
      const w = buf.readUInt32BE(16);
      const h = buf.readUInt32BE(20);
      if (w !== Number(size) || h !== Number(size)) {
        fail(`${from}["${size}"]: ${file} is ${w}x${h}, expected ${size}x${size}`, file);
      }
    }
  }

  for (const page of htmlPages(manifest)) {
    if (!exists(page)) continue;
    const html = readText(page);
    const lineOf = (index) => html.slice(0, index).split("\n").length;
    const found = htmlComments(html);
    for (const c of found.comments) fail(`HTML comment. ${COMMENT_MESSAGE}`, page, lineOf(c.start));
    for (const c of found.styleComments) fail(`CSS comment inside <style>. ${COMMENT_MESSAGE}`, page, lineOf(c.start));
    const noComments = html.replace(/<!--[\s\S]*?-->/g, (s) => s.replace(/[^\n]/g, " "));

    const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = scriptRe.exec(noComments))) {
      const attrs = m[1];
      const type = (/\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs) || [])[1] || "";
      const isCode = !type || /^(module|text\/javascript|application\/javascript)$/i.test(type);
      if (isCode && !/\bsrc\s*=/i.test(attrs) && m[2].trim()) {
        fail("inline <script> will not run under Manifest V3's content security policy; move it to a .js file", page, lineOf(m.index));
      }
    }
    const noStyle = noComments.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, a, body, c) => a + body.replace(/[^\n]/g, " ") + c);
    const tagRe = /<[a-zA-Z][^>]*>/g;
    while ((m = tagRe.exec(noStyle))) {
      const handler = /\s(on[a-z]+)\s*=/i.exec(m[0]);
      if (handler) {
        fail(`inline ${handler[1]}= handler will not run under Manifest V3's content security policy; use addEventListener`, page, lineOf(m.index));
      }
      if (/\b(?:href|src)\s*=\s*["']?\s*javascript:/i.test(m[0])) {
        fail("javascript: URL will not run under Manifest V3's content security policy", page, lineOf(m.index));
      }
    }
    const dir = path.posix.dirname(page);
    for (const ref of htmlRefs(html)) {
      if (ref.remote) {
        if (/^data:/i.test(ref.url)) continue;
        fail(
          `<${ref.tag} ${ref.attr}="${ref.url}"> loads from outside the extension. PRIVACY.md promises no remote code and no other hosts; bundle the file instead.`,
          page,
          ref.line
        );
      } else {
        const file = path.posix.normalize(path.posix.join(dir, ref.url.replace(/^\//, "").split(/[?#]/)[0]));
        if (!exists(file)) fail(`<${ref.tag} ${ref.attr}="${ref.url}"> points at a file that does not exist`, page, ref.line);
      }
    }
  }

  if (exists("UPDATE.md")) {
    const zipLine = /^zip\s+-\S+\s+\S*<version>\S*\.zip\s+(.+)$/m.exec(readText("UPDATE.md"));
    if (!zipLine) {
      warn("couldn't find the `zip ... learntube-<version>.zip ...` command in UPDATE.md, so its file list was not checked", "UPDATE.md");
    } else {
      const args = zipLine[1].split(/\s+-x\s+/)[0].trim().split(/\s+/);
      const isDir = (p) => exists(p) && statSync(path.join(ROOT, p)).isDirectory();
      for (const a of args) {
        if (!exists(a)) fail(`UPDATE.md's zip command lists "${a}", which does not exist`, "UPDATE.md");
      }
      for (const file of shippedFiles(manifest)) {
        const covered = args.some((a) => a === file || (isDir(a) && file.startsWith(a.replace(/\/$/, "") + "/")));
        if (!covered) {
          fail(`${file} ships with the extension but is missing from the zip command in UPDATE.md (step 3); a release zipped from it would not load`, "UPDATE.md");
        }
      }
    }
  }

  const base = process.env.BASE_SHA;
  if (base) checkVersionAgainst(base);
  else if (process.env.GITHUB_EVENT_NAME === "pull_request") {
    fail("BASE_SHA is not set, so this pull request's version can't be compared with the branch it targets", "manifest.json");
  }
}

if (DUPLICATED_FILES.every(exists)) {
  const sources = Object.fromEntries(DUPLICATED_FILES.map((file) => [file, readText(file)]));
  for (const problem of duplicatedHelperProblems(sources)) fail(problem.message, problem.file, problem.line);
}

const show = ({ message, file, line }) => `  ${file ? `${file}${line ? `:${line}` : ""}: ` : ""}${message}`;
if (!inActions) {
  for (const w of warnings) console.log(`warning${show(w)}`);
  for (const e of errors) console.error(`error${show(e)}`);
}
if (errors.length) {
  console.error(`\n${errors.length} problem${errors.length === 1 ? "" : "s"} found.`);
  process.exit(1);
}
if (manifest) {
  const files = shippedFiles(manifest);
  console.log(
    `OK: ${manifest.name} ${manifest.version}, ${files.length} shipped files, permissions [${(manifest.permissions || []).join(", ")}]` +
      (warnings.length ? `, ${warnings.length} warning${warnings.length === 1 ? "" : "s"}` : "")
  );
}
