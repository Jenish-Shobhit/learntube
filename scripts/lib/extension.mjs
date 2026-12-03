// What the extension is made of, worked out from manifest.json rather than
// kept as a second list: the manifest, every file it names, and every local
// file those HTML pages load. check-extension, package and smoke all use this,
// so "the package" means the same thing in all three.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
// An icon entry is either one path or a { "16": path, ... } map.
const iconPaths = (v) => (v && typeof v === "object" ? Object.values(v) : asList(v));
const clean = (p) => String(p).replace(/^\//, "").split(/[?#]/)[0];

// Every file path manifest.json names, as { file, from } so a missing one can
// be reported against the key that asked for it.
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
    // Glob entries name no single file; the files they match must be listed
    // somewhere else in the manifest to ship.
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

// The HTML pages the manifest opens (the popup today).
export function htmlPages(manifest) {
  return [...new Set(manifestRefs(manifest).map((r) => r.file).filter((f) => /\.html?$/i.test(f)))];
}

const isRemote = (url) => /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(url);

// What an HTML page loads: [{ tag, attr, url, line, remote }]. A small scanner,
// enough for hand-written extension pages; <style> blocks and comments are
// blanked first so CSS and commented-out markup can't be read as tags.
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

// The shipped set: sorted, unique, repo-relative POSIX paths.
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

// Copy the shipped set into `dir`, keeping relative paths. Throws on a file
// that isn't there, which is exactly the package Chrome would refuse to load.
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
