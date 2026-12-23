import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export function readText(rel) {
  return readFileSync(path.join(ROOT, rel), "utf8");
}

export function exists(rel) {
  return existsSync(path.join(ROOT, rel));
}

export function readManifest() {
  return JSON.parse(readText("manifest.json"));
}

const asList = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const iconPaths = (v) => (v && typeof v === "object" ? Object.values(v) : asList(v));
const clean = (p) => String(p).replace(/^\//, "").split(/[?#]/)[0];

export function manifestRefs(manifest) {
  const refs = [];
  const add = (from, value) => {
    for (const v of asList(value)) if (typeof v === "string" && v) refs.push({ file: clean(v), from });
  };

  asList(manifest.content_scripts).forEach((cs, i) => {
    add(`content_scripts[${i}].js`, cs.js);
    add(`content_scripts[${i}].css`, cs.css);
  });
  add("icons", iconPaths(manifest.icons));
  for (const key of ["action", "browser_action", "page_action"]) {
    if (!manifest[key]) continue;
    add(`${key}.default_popup`, manifest[key].default_popup);
    add(`${key}.default_icon`, iconPaths(manifest[key].default_icon));
  }
  if (manifest.background) {
    add("background.service_worker", manifest.background.service_worker);
    add("background.scripts", manifest.background.scripts);
    add("background.page", manifest.background.page);
  }
  add("options_page", manifest.options_page);
  add("options_ui.page", manifest.options_ui && manifest.options_ui.page);
  add("side_panel.default_path", manifest.side_panel && manifest.side_panel.default_path);
  add("devtools_page", manifest.devtools_page);
  for (const [k, v] of Object.entries(manifest.chrome_url_overrides || {})) add(`chrome_url_overrides.${k}`, v);
  asList(manifest.web_accessible_resources).forEach((war, i) => {
    add(
      `web_accessible_resources[${i}]`,
      asList(war && war.resources).filter((r) => !/[*?]/.test(r))
    );
  });
  asList(manifest.declarative_net_request && manifest.declarative_net_request.rule_resources).forEach(
    (r, i) => add(`declarative_net_request.rule_resources[${i}]`, r && r.path)
  );
  return refs;
}

export function htmlPages(manifest) {
  return [...new Set(manifestRefs(manifest).map((r) => r.file).filter((f) => /\.html?$/i.test(f)))];
}

const isRemote = (url) => /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(url);

export function htmlRefs(html) {
  const blank = (s) => s.replace(/[^\n]/g, " ");
  const text = html
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, a, body, c) => a + blank(body) + c);
  const refs = [];
  const tagRe = /<(script|link|img|iframe|source|audio|video)\b([^>]*)>/gi;
  let m;
  while ((m = tagRe.exec(text))) {
    const attrRe = /\b(src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
    let a;
    while ((a = attrRe.exec(m[2]))) {
      const url = (a[2] ?? a[3] ?? a[4] ?? "").trim();
      if (!url || url.startsWith("#")) continue;
      refs.push({
        tag: m[1].toLowerCase(),
        attr: a[1].toLowerCase(),
        url,
        remote: isRemote(url),
        line: text.slice(0, m.index).split("\n").length,
      });
    }
  }
  return refs;
}

export function shippedFiles(manifest = readManifest()) {
  const files = new Set(["manifest.json"]);
  for (const { file } of manifestRefs(manifest)) files.add(file);
  for (const page of htmlPages(manifest)) {
    if (!exists(page)) continue;
    const dir = path.posix.dirname(page);
    for (const ref of htmlRefs(readText(page))) {
      if (!ref.remote) files.add(path.posix.normalize(path.posix.join(dir, clean(ref.url))));
    }
  }
  if (manifest.default_locale) for (const f of walk("_locales")) files.add(f);
  return [...files].sort();
}

function walk(rel) {
  if (!exists(rel)) return [];
  return readdirSync(path.join(ROOT, rel), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(`${rel}/${e.name}`) : e.name === ".DS_Store" ? [] : [`${rel}/${e.name}`]
  );
}

export function stage(dir, manifest = readManifest()) {
  const files = shippedFiles(manifest);
  for (const rel of files) {
    const src = path.join(ROOT, rel);
    if (!existsSync(src)) throw new Error(`${rel} is named by the extension but does not exist`);
    if (statSync(src).isDirectory()) throw new Error(`${rel} is a directory; name its files instead`);
    const dest = path.join(dir, rel);
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(src, dest);
  }
  return files;
}

export function stageZip(zipPath, dir, manifest = readManifest()) {
  mkdirSync(dir, { recursive: true });
  execFileSync("unzip", ["-q", path.resolve(zipPath), "-d", dir], { stdio: ["ignore", "inherit", "inherit"] });
  const expected = shippedFiles(manifest);
  const found = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/"));
  return [
    ...expected.filter((f) => !found.includes(f)).map((f) => `the zip is missing ${f}`),
    ...found.filter((f) => !expected.includes(f)).map((f) => `the zip has a file that should not ship: ${f}`),
    ...expected
      .filter((f) => found.includes(f) && !readFileSync(path.join(dir, f)).equals(readFileSync(path.join(ROOT, f))))
      .map((f) => `${f} in the zip differs from the one in this commit`),
  ];
}

export async function stageRef(ref, dest) {
  const git = (...a) => execFileSync("git", a, { cwd: ROOT, maxBuffer: 1 << 30 });
  const commit = git("rev-parse", "--verify", `${ref}^{commit}`).toString().trim();
  const src = realpathSync(mkdtempSync(path.join(os.tmpdir(), "learntube-ref-")));
  try {
    execFileSync("tar", ["-x", "-C", src], { input: git("archive", "--format=tar", commit) });
    const lib = path.join(src, "scripts", "lib", "extension.mjs");
    mkdirSync(path.dirname(lib), { recursive: true });
    copyFileSync(path.join(ROOT, "scripts", "lib", "extension.mjs"), lib);
    (await import(pathToFileURL(lib).href)).stage(dest);
  } finally {
    rmSync(src, { recursive: true, force: true });
  }
  return commit;
}
