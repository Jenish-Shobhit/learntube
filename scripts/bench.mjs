#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { ROOT, stage } from "./lib/extension.mjs";
import { DEFAULT_SCENARIOS, SCENARIOS, storageSeed } from "./lib/bench-fixtures.mjs";
import { analyzeRun, mannWhitney, slope, summarize } from "./lib/bench-analysis.mjs";

const HELP = `Usage: npm run bench -- [options]

  --compare <ref>     A/B mode: the extension at <ref> (baseline) vs the working tree (candidate)
  --runs <n>          measured runs per variant and scenario (default 10)
  --warmup <n>        leading rounds measured and discarded (default 1)
  --throttle <x>      CPU slowdown via the DevTools Protocol, e.g. 4 (default 1 = none)
  --scenario <list>   comma-separated: ${Object.keys(SCENARIOS).join(", ")}
                      (default: ${DEFAULT_SCENARIOS.join(", ")})
  --batches <n>       row batches appended after load (default: per scenario, 4)
  --control           also run the no-extension control in --compare mode
  --no-control        skip the no-extension control
  --quiet <ms>        no extension/render activity for this long ends the load window (default 2000)
  --batch-quiet <ms>  the same after each appended batch (default 1000)
  --keep              keep the staged extensions and browser profile (prints where)

Without --compare: the working tree next to a no-extension control. With it: <ref> is staged
from git (the working tree is not touched) and runs interleaved with the working tree.
Every www.youtube.com request is answered with a generated page, which fires yt-navigate-finish
once it is built, as YouTube does after its first render; any other host is aborted.

Per run (a fresh tab; CPU profile at 100 µs + trace of the page's renderer):
  settled          navigationStart to the end of the last extension script or style/layout/paint
                   pass. Recording stops after --quiet ms with none; the time is the last activity.
  extension script CPU samples with a chrome-extension://<id>/ frame anywhere on the stack.
  style + layout   UpdateLayoutTree + Layout on the page's main thread (compare with the control).
  ... / batch      the same for each batch of rows appended after load, as infinite scroll does.
  script growth    least-squares slope of script time across the batches (O(total) work shows here).
  storage calls    chrome.storage requests the page made (load + batches).
  DOM nodes        live nodes after load, counted after a forced garbage collection.
A run is invalid, and left out of every median, if something LearnTube should have put on the
page is missing when the load window ends (each scenario names what it looks for).
Reported: median [interquartile range] over the measured runs. In --compare mode, "beyond noise"
is a two-sided Mann-Whitney U test, Holm-corrected to 5% over all headline numbers, plus a change
of at least 1%. Raw per-run data and metadata go to dist/bench/.
`;

const { values: opt } = parseArgs({
  options: {
    compare: { type: "string" },
    runs: { type: "string", default: "10" },
    warmup: { type: "string", default: "1" },
    throttle: { type: "string", default: "1" },
    scenario: { type: "string" },
    batches: { type: "string" },
    control: { type: "boolean", default: false },
    "no-control": { type: "boolean", default: false },
    quiet: { type: "string", default: "2000" },
    "batch-quiet": { type: "string", default: "1000" },
    keep: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});
if (opt.help) {
  console.log(HELP);
  process.exit(0);
}
const int = (name, min) => {
  const n = Number(opt[name]);
  if (!Number.isFinite(n) || n < min) {
    console.error(`--${name} must be a number >= ${min}`);
    process.exit(2);
  }
  return n;
};
const RUNS = int("runs", 1);
const WARMUP = int("warmup", 0);
const THROTTLE = int("throttle", 1);
const QUIET_MS = int("quiet", 200);
const BATCH_QUIET_MS = int("batch-quiet", 200);
const BATCHES = opt.batches === undefined ? null : int("batches", 0);
const scenarioNames = opt.scenario ? opt.scenario.split(",").map((s) => s.trim()) : DEFAULT_SCENARIOS;
for (const s of scenarioNames)
  if (!SCENARIOS[s]) {
    console.error(`unknown scenario "${s}" (have: ${Object.keys(SCENARIOS).join(", ")})`);
    process.exit(2);
  }
const COMPARE = opt.compare || null;
const WITH_CONTROL = !opt["no-control"] && (!COMPARE || opt.control);

const ORIGIN = "https://www.youtube.com";
const STUB = '<!doctype html><html><head><meta charset="utf-8"><title>stub</title></head><body><ytd-app></ytd-app></body></html>';
const SAMPLING_US = 100;
const RUN_TIMEOUT_MS = 30_000;
const VIEWPORT = { width: 1440, height: 900 };
const TRACE_CATEGORIES = [
  "devtools.timeline",
  "disabled-by-default-devtools.timeline",
  "blink.user_timing",
  "loading",
  "extensions",
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim();
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 12);
const log = (s) => process.stderr.write(s);

async function stageRef(ref, tmp, dest) {
  const commit = git("rev-parse", "--verify", `${ref}^{commit}`);
  const src = path.join(tmp, `src-${commit.slice(0, 12)}`);
  mkdirSync(src, { recursive: true });
  const tar = execFileSync("git", ["archive", "--format=tar", commit], { cwd: ROOT, maxBuffer: 1 << 30 });
  execFileSync("tar", ["-x", "-C", src], { input: tar });
  const lib = path.join(src, "scripts", "lib", "extension.mjs");
  mkdirSync(path.dirname(lib), { recursive: true });
  copyFileSync(path.join(ROOT, "scripts", "lib", "extension.mjs"), lib);
  const mod = await import(pathToFileURL(lib).href);
  mod.stage(dest);
  return commit;
}

function describeBuild(dir) {
  const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"));
  return {
    version: manifest.version,
    contentJs: sha256(path.join(dir, "content.js")),
    css: sha256(path.join(dir, "subscriptions-list.css")),
  };
}

let context;
let admin;
let enabled = null;
let allIds = [];
const offHost = [];
let fetches = 0;
let servedPage = { url: null, html: STUB };

async function launch(dirs, profileDir) {
  context = await chromium.launchPersistentContext(profileDir, {
    channel: "chromium",
    headless: true,
    viewport: VIEWPORT,
    args: [
      `--disable-extensions-except=${dirs.join(",")}`,
      `--load-extension=${dirs.join(",")}`,
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
    ],
  });
  context.setDefaultTimeout(RUN_TIMEOUT_MS);
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith(`${ORIGIN}/`)) {
      if (request.resourceType() === "document") {
        const html = url === servedPage.url ? servedPage.html : STUB;
        return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
      }
      if (!/\/favicon\.ico$/.test(url)) fetches++;
      return route.fulfill({ status: 204, body: "" });
    }
    if (/^(chrome|chrome-extension|devtools|about|data|blob):/.test(url)) return route.continue();
    offHost.push(url);
    return route.abort();
  });
  admin = context.pages()[0] || (await context.newPage());
  await admin.goto("chrome://extensions/");
  const info = await admin.evaluate(() => {
    const { chrome } = globalThis;
    return chrome.developerPrivate
      .getExtensionsInfo({ includeDisabled: true })
      .then((all) => all.map((e) => ({ id: e.id, path: e.path })));
  });
  allIds = info.map((e) => e.id);
  return info;
}

async function enableOnly(id) {
  if (enabled === id) return;
  await admin.evaluate(
    async ([ids, want]) => {
      const { chrome } = globalThis;
      for (const x of ids) await chrome.management.setEnabled(x, x === want);
    },
    [allIds, id]
  );
  enabled = id;
}

async function inExtension(id, fn, arg) {
  const page = await context.newPage();
  try {
    await page.goto(`chrome-extension://${id}/popup.html`);
    return await page.evaluate(fn, arg);
  } finally {
    await page.close();
  }
}

async function snapshotStorage(id) {
  return inExtension(
    id,
    async () => {
      const { chrome } = globalThis;
      const c = (v) =>
        JSON.stringify(v, (k, x) =>
          x && typeof x === "object" && !Array.isArray(x)
            ? Object.keys(x)
                .sort()
                .reduce((o, key) => ((o[key] = x[key]), o), {})
            : x
        );
      const [sync, local] = await Promise.all([chrome.storage.sync.get(null), chrome.storage.local.get(null)]);
      return { sync, local, syncKey: c(sync), localKey: c(local) };
    }
  );
}

async function restoreStorage(id, snap) {
  return inExtension(
    id,
    async (snap) => {
      const { chrome } = globalThis;
      const c = (v) =>
        JSON.stringify(v, (k, x) =>
          x && typeof x === "object" && !Array.isArray(x)
            ? Object.keys(x)
                .sort()
                .reduce((o, key) => ((o[key] = x[key]), o), {})
            : x
        );
      const wrote = [];
      for (const area of ["sync", "local"]) {
        const now = await chrome.storage[area].get(null);
        if (c(now) === snap[area + "Key"]) continue;
        await chrome.storage[area].clear();
        await chrome.storage[area].set(snap[area]);
        wrote.push(area);
      }
      return wrote;
    },
    snap
  );
}

async function setupStorage(id, seed) {
  await enableOnly(id);
  await inExtension(
    id,
    async (s) => {
      const { chrome } = globalThis;
      await chrome.storage.sync.clear();
      await chrome.storage.local.clear();
      await chrome.storage.sync.set(s.sync);
      await chrome.storage.local.set(s.local);
    },
    seed
  );
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  await page.goto(`${ORIGIN}/bench-setup`);
  await waitQuiet(cdp, QUIET_MS, RUN_TIMEOUT_MS);
  await page.close();
  return snapshotStorage(id);
}

async function waitQuiet(cdp, quietMs, timeoutMs) {
  const start = Date.now();
  let last = -1;
  let since = Date.now();
  for (;;) {
    const { metrics } = await cdp.send("Performance.getMetrics");
    const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
    const busy = m.ScriptDuration + m.RecalcStyleDuration + m.LayoutDuration;
    if (busy !== last) {
      last = busy;
      since = Date.now();
    }
    if (Date.now() - since >= quietMs) return { ok: true, metrics: m };
    if (Date.now() - start > timeoutMs) return { ok: false, metrics: m };
    await sleep(100);
  }
}

async function runOnce(variant, sc, fixture) {
  await enableOnly(variant.id);
  const restored = variant.id ? await restoreStorage(variant.id, variant.snapshots[fixture.seedKey]) : [];
  await sleep(150);
  servedPage = { url: ORIGIN + sc.path, html: fixture.html };
  fetches = 0;
  const page = await context.newPage();
  const problems = [];
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const cdp = await context.newCDPSession(page);
  const events = [];
  cdp.on("Tracing.dataCollected", (e) => {
    for (const ev of e.value) events.push(ev);
  });
  try {
    if (THROTTLE > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });
    await cdp.send("Performance.enable");
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: SAMPLING_US });
    await cdp.send("Profiler.start");
    await cdp.send("Tracing.start", {
      traceConfig: { includedCategories: TRACE_CATEGORIES, recordMode: "recordAsMuchAsPossible" },
      transferMode: "ReportEvents",
    });
    await page.goto(ORIGIN + sc.path, { waitUntil: "commit" });
    const q = await waitQuiet(cdp, QUIET_MS, RUN_TIMEOUT_MS);
    if (!q.ok) problems.push(`never quiet within ${RUN_TIMEOUT_MS / 1000}s of loading`);
    await page.evaluate(() => performance.mark("bench:load-quiet"));
    if (variant.id && sc.expect) {
      const missing = await page.evaluate((sels) => sels.filter((s) => !globalThis.document.querySelector(s)), sc.expect);
      if (missing.length) problems.push(`LearnTube did not do its work on load: nothing matches ${missing.join(", ")}`);
    }
    await cdp.send("HeapProfiler.collectGarbage");
    const afterGc = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
    for (let k = 1; k <= fixture.batches.length; k++) {
      const b = fixture.batches[k - 1];
      await page.evaluate(
        ({ k, container, html }) => {
          const { document } = globalThis;
          performance.mark(`bench:batch-${k}`);
          const list = document.querySelector(container);
          const t = document.createElement("template");
          t.innerHTML = html;
          list.insertBefore(t.content, list.querySelector(":scope > ytd-continuation-item-renderer"));
        },
        { k, container: b.container, html: b.html }
      );
      const qb = await waitQuiet(cdp, BATCH_QUIET_MS, RUN_TIMEOUT_MS);
      if (!qb.ok) problems.push(`never quiet within ${RUN_TIMEOUT_MS / 1000}s of batch ${k}`);
      await page.evaluate((k) => performance.mark(`bench:batch-${k}-quiet`), k);
    }
    const { profile } = await cdp.send("Profiler.stop");
    const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r));
    await cdp.send("Tracing.end");
    await done;
    const r = analyzeRun({ events, profile, url: ORIGIN + sc.path, expected: variant.id, batches: fixture.batches.length });
    if (r.load) {
      r.load.nodes = afterGc.Nodes;
      r.load.heapMB = afterGc.JSHeapUsedSize / 1048576;
    }
    r.problems = problems.concat(r.problems || [], errors.map((e) => `uncaught error: ${e}`));
    r.valid = r.valid && r.problems.length === 0;
    r.warnings = [];
    if (r.load && r.load.maxGapMs > 0.8 * QUIET_MS)
      r.warnings.push(`a ${Math.round(r.load.maxGapMs)} ms pause during load, close to --quiet ${QUIET_MS}`);
    for (const [k, b] of (r.batches || []).entries())
      if (b.maxGapMs > 0.8 * BATCH_QUIET_MS)
        r.warnings.push(`a ${Math.round(b.maxGapMs)} ms pause after batch ${k + 1}, close to --batch-quiet ${BATCH_QUIET_MS}`);
    r.fetches = fetches;
    r.restored = restored;
    return r;
  } catch (e) {
    return { valid: false, problems: problems.concat(`run failed: ${e.message.split("\n")[0]}`) };
  } finally {
    await page.close().catch(() => {});
  }
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const binom = (n, k) => {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
};

const METRICS = [
  { key: "settle", label: "settled after load", unit: "ms", headline: true, get: (r) => r.load.settleMs },
  { key: "script", label: "extension script, load", unit: "ms", headline: true, ext: true, get: (r) => r.load.extScriptMs },
  { key: "styleLayout", label: "style + layout, load", unit: "ms", headline: true, get: (r) => r.load.styleLayoutMs },
  { key: "batchScript", label: "extension script / batch", unit: "ms", headline: true, ext: true, batch: true, get: (r) => mean(r.batches.map((b) => b.extScriptMs)) },
  { key: "batchStyleLayout", label: "style + layout / batch", unit: "ms", headline: true, batch: true, get: (r) => mean(r.batches.map((b) => b.styleLayoutMs)) },
  { key: "storage", label: "chrome.storage calls / run", unit: "", headline: true, ext: true, get: (r) => r.load.storageCalls + sum(r.batches.map((b) => b.storageCalls)) },
  { key: "batchGrowth", label: "script growth / batch", unit: "ms", ext: true, batch: true, get: (r) => slope(r.batches.map((b) => b.extScriptMs)) },
  { key: "batchSettle", label: "batch handled within", unit: "ms", batch: true, get: (r) => mean(r.batches.map((b) => b.settleMs)) },
  { key: "longTasks", label: "long tasks > 50 ms, load", unit: "", get: (r) => r.load.longTasks },
  { key: "tbt", label: "blocking time > 50 ms, load", unit: "ms", get: (r) => r.load.tbtMs },
  { key: "fcp", label: "first contentful paint", unit: "ms", get: (r) => r.load.fcpMs },
  { key: "nodes", label: "DOM nodes after load", unit: "", get: (r) => r.load.nodes },
];

const fmt = (x, unit) => {
  if (x === null || x === undefined || !isFinite(x)) return "—";
  if (unit !== "ms") return Number.isInteger(x) ? String(x) : x.toFixed(1);
  const a = Math.abs(x);
  return a >= 100 ? x.toFixed(0) : a >= 10 ? x.toFixed(1) : x.toFixed(2);
};
const fmtSigned = (x, unit) => (x === null || !isFinite(x) ? "—" : (x > 0 ? "+" : x < 0 ? "−" : "±") + fmt(Math.abs(x), unit));
const cell = (s, unit) => (s ? `${fmt(s.median, unit)} [${fmt(s.q1, unit)}–${fmt(s.q3, unit)}]` : "—");
const pad = (s, n) => (s.length >= n ? s : s + " ".repeat(n - s.length));

function values(runs, m) {
  return runs.filter((r) => r.valid).map((r) => m.get(r)).filter((x) => typeof x === "number" && isFinite(x));
}

function perBatch(runs, k, field) {
  return summarize(runs.filter((r) => r.valid).map((r) => r.batches[k] && r.batches[k][field]));
}

function hotSpots(runs, n) {
  const totals = new Map();
  const valid = runs.filter((r) => r.valid);
  for (const r of valid) for (const [k, ms] of r.hot.inclusive) totals.set(k, (totals.get(k) || 0) + ms);
  return [...totals.entries()]
    .map(([k, ms]) => [k, ms / valid.length])
    .sort((a, b) => b[1] - a[1])
    .slice(0, n);
}

const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "learntube-bench-")));
const loadStart = os.loadavg();
const started = Date.now();
let exitCode = 0;

try {
  const head = git("rev-parse", "HEAD");
  const dirty = git("status", "--porcelain").length > 0;
  const variants = [];
  let compareCommit = null;
  if (COMPARE) {
    const dir = path.join(tmp, "baseline");
    compareCommit = await stageRef(COMPARE, tmp, dir);
    variants.push({ key: "baseline", label: `baseline (${COMPARE})`, dir });
  }
  const candidateDir = path.join(tmp, "candidate");
  stage(candidateDir);
  variants.push({ key: "candidate", label: COMPARE ? "candidate (working tree)" : "LearnTube (working tree)", dir: candidateDir });
  if (WITH_CONTROL) variants.push({ key: "control", label: "no extension", dir: null });
  for (const v of variants) if (v.dir) v.build = describeBuild(v.dir);

  const exts = variants.filter((v) => v.dir);
  const info = await launch(
    exts.map((v) => v.dir),
    path.join(tmp, "profile")
  );
  for (const v of variants) {
    v.id = null;
    if (!v.dir) continue;
    const hit = info.find((e) => realpathSync(e.path) === v.dir);
    if (!hit) throw new Error(`Chrome did not load ${v.label} (${v.dir})`);
    v.id = hit.id;
  }
  const versionPage = await context.newPage();
  const chromiumVersion = (await (await context.newCDPSession(versionPage)).send("Browser.getVersion")).product;
  await versionPage.close();

  const head7 = head.slice(0, 7);
  const meta = {
    tool: "scripts/bench.mjs",
    date: new Date().toISOString(),
    mode: COMPARE ? "compare" : "single",
    git: { commit: head, dirty, compare: COMPARE ? { ref: COMPARE, commit: compareCommit } : null },
    chromium: chromiumVersion,
    machine: {
      cpu: os.cpus()[0].model,
      cores: os.cpus().length,
      platform: `${os.platform()} ${os.release()} ${os.arch()}`,
      memoryGB: Math.round(os.totalmem() / 2 ** 30),
      loadAverageAtStart: loadStart.map((x) => +x.toFixed(2)),
    },
    node: process.version,
    settings: {
      runs: RUNS,
      warmup: WARMUP,
      cpuThrottle: THROTTLE,
      batches: BATCHES,
      quietMs: QUIET_MS,
      batchQuietMs: BATCH_QUIET_MS,
      samplingIntervalUs: SAMPLING_US,
      viewport: VIEWPORT,
      order: "interleaved; the variant order reverses every round (A B C, C B A, ...)",
    },
    variants: variants.map((v) => ({ key: v.key, label: v.label, build: v.build || null })),
  };
  const header =
    `LearnTube benchmark — ${COMPARE ? `${COMPARE} (${compareCommit.slice(0, 7)}) vs working tree` : "working tree"} at ${head7}${dirty ? " + uncommitted changes" : ""}\n` +
    `${chromiumVersion} · ${meta.machine.cpu} (${meta.machine.cores} cores) · ${meta.machine.platform}\n` +
    `CPU throttle ${THROTTLE}× · ${RUNS} runs per variant after ${WARMUP} warm-up round${WARMUP === 1 ? "" : "s"} · ` +
    `load average at start ${loadStart.map((x) => x.toFixed(1)).join(" ")}`;
  log(header + "\n\n");

  const fixtures = {};
  for (const name of scenarioNames) {
    const sc = Object.assign({}, SCENARIOS[name]);
    if (BATCHES !== null) sc.batches = BATCHES;
    const seed = storageSeed(sc);
    fixtures[name] = {
      sc,
      seed,
      seedKey: JSON.stringify(sc.settings || {}),
      html: sc.page(sc),
      batches: Array.from({ length: sc.batches }, (_, k) => sc.batch(sc, k)),
    };
  }
  for (const v of exts) {
    v.snapshots = {};
    for (const f of Object.values(fixtures))
      if (!v.snapshots[f.seedKey]) v.snapshots[f.seedKey] = await setupStorage(v.id, f.seed);
  }

  const results = {};
  for (const name of scenarioNames) {
    const f = fixtures[name];
    results[name] = Object.fromEntries(variants.map((v) => [v.key, []]));
    log(`${pad(name, 14)} `);
    for (let round = 0; round < WARMUP + RUNS; round++) {
      const order = round % 2 === 0 ? variants : variants.slice().reverse();
      for (const v of order) {
        const r = await runOnce(v, f.sc, f);
        r.round = round;
        r.warmup = round < WARMUP;
        if (!r.warmup) results[name][v.key].push(r);
        log(r.valid ? (r.warmup ? "w" : ".") : "x");
      }
    }
    log("\n");
  }
  const loadEnd = os.loadavg();
  meta.machine.loadAverageAtEnd = loadEnd.map((x) => +x.toFixed(2));
  meta.durationMin = +((Date.now() - started) / 60000).toFixed(1);

  const out = { meta, scenarios: {} };
  const comparisons = [];
  for (const name of scenarioNames) {
    const f = fixtures[name];
    const sres = { about: f.sc.about, path: f.sc.path, batches: f.batches.length, batchSize: f.sc.batchSize, variants: {} };
    for (const v of variants) {
      const runs = results[name][v.key];
      const summary = {};
      for (const m of METRICS) if (!(m.ext && !v.id)) summary[m.key] = summarize(values(runs, m));
      summary.perBatchScript = f.batches.map((_, k) => perBatch(runs, k, "extScriptMs"));
      summary.perBatchStyleLayout = f.batches.map((_, k) => perBatch(runs, k, "styleLayoutMs"));
      sres.variants[v.key] = {
        label: v.label,
        valid: runs.filter((r) => r.valid).length,
        invalid: runs.filter((r) => !r.valid).map((r) => r.problems),
        summary,
        hotSpots: v.id ? hotSpots(runs, 15) : [],
        runs,
      };
    }
    if (COMPARE)
      for (const m of METRICS.filter((m) => m.headline)) {
        const a = values(results[name].baseline, m);
        const b = values(results[name].candidate, m);
        if (!a.length || !b.length) continue;
        comparisons.push({ scenario: name, metric: m.key, ...mannWhitney(a, b), a, b });
      }
    out.scenarios[name] = sres;
  }
  for (const c of comparisons) {
    const ma = summarize(c.a).median;
    const mb = summarize(c.b).median;
    c.baseline = ma;
    c.candidate = mb;
    c.delta = mb - ma;
    c.deltaPct = ma ? (100 * (mb - ma)) / ma : null;
    const m = METRICS.find((x) => x.key === c.metric);
    c.material = Math.abs(c.delta) >= Math.max(0.01 * Math.abs(ma), m.unit === "ms" ? 0.1 : 1);
    delete c.a;
    delete c.b;
  }
  const FAMILY_ALPHA = 0.05;
  const byP = comparisons.slice().sort((x, y) => x.p - y.p);
  let holmOpen = true;
  byP.forEach((c, i) => {
    c.threshold = FAMILY_ALPHA / (byP.length - i);
    holmOpen = holmOpen && c.p < c.threshold;
    c.significant = holmOpen && c.material;
  });
  const minP = 2 / binom(2 * RUNS, RUNS);
  out.comparison = COMPARE
    ? { test: "two-sided Mann-Whitney U, Holm-corrected, |change| >= 1% of baseline", familyAlpha: FAMILY_ALPHA, smallestPossibleP: minP, results: comparisons }
    : null;

  const lines = [header, "Medians [interquartile range] over the measured runs; times in ms.", ""];
  const W = 30;
  for (const name of scenarioNames) {
    const s = out.scenarios[name];
    lines.push(`${name} — ${s.about}`);
    const head2 = COMPARE ? ["baseline", "candidate", "change", "beyond noise?"] : WITH_CONTROL ? ["LearnTube", "no extension", "extension adds"] : ["LearnTube"];
    lines.push("  " + pad("", W) + head2.map((h) => pad(h, 24)).join(""));
    for (const m of METRICS) {
      if (m.batch && !s.batches) continue;
      const row = ["  " + pad(m.label, W)];
      const stat = (k) => s.variants[k] && s.variants[k].summary[m.key];
      const diff = (k1, k2) => (stat(k1) && stat(k2) ? fmtSigned(stat(k2).median - stat(k1).median, m.unit) : "");
      if (COMPARE) {
        row.push(pad(cell(stat("baseline"), m.unit), 24), pad(cell(stat("candidate"), m.unit), 24));
        const c = comparisons.find((x) => x.scenario === name && x.metric === m.key);
        if (c) {
          const pct = c.deltaPct === null ? "—" : (c.deltaPct > 0 ? "+" : c.deltaPct < 0 ? "−" : "") + Math.abs(c.deltaPct).toFixed(1) + "%";
          row.push(pad(`${fmtSigned(c.delta, m.unit)} (${pct})`, 24));
          const p = c.p < 0.001 ? c.p.toExponential(0) : c.p.toFixed(3);
          row.push(pad(c.significant ? (c.delta < 0 ? "yes: better" : "yes: WORSE") : "no", 13) + `p ${p}`);
        } else row.push(pad(diff("baseline", "candidate"), 24));
        if (WITH_CONTROL && stat("control")) row.push(`  (no extension: ${cell(stat("control"), m.unit)})`);
      } else {
        row.push(pad(cell(stat("candidate"), m.unit), 24));
        if (WITH_CONTROL && !m.ext) row.push(pad(cell(stat("control"), m.unit), 24), diff("control", "candidate"));
        else if (WITH_CONTROL) row.push("—");
      }
      lines.push(row.join("").trimEnd());
    }
    if (s.batches) {
      for (const k of COMPARE ? ["baseline", "candidate"] : ["candidate"]) {
        const pb = s.variants[k].summary.perBatchScript.map((x) => fmt(x && x.median, "ms")).join("  ");
        lines.push(`  ${pad(`script by batch${COMPARE ? ` (${k})` : ""}`, W)}${pb}   (${s.batchSize} rows each)`);
      }
    }
    const hot = s.variants.candidate.hotSpots.slice(0, 4);
    if (hot.length) lines.push(`  ${pad("busiest (incl., per run)", W)}${hot.map(([k, ms]) => `${k.split(" ")[0]} ${fmt(ms, "ms")}`).join(" · ")}`);
    for (const v of variants) {
      const bad = s.variants[v.key].invalid;
      if (bad.length) lines.push(`  ! ${v.label}: ${bad.length} invalid run(s): ${[...new Set(bad.flat())].join("; ")}`);
    }
    lines.push("");
  }
  const noise = [];
  for (const m of METRICS.filter((m) => m.headline && m.unit === "ms")) {
    const rel = [];
    for (const name of scenarioNames)
      for (const v of variants) {
        const s = out.scenarios[name].variants[v.key].summary[m.key];
        if (s && s.median > 0.5) rel.push((100 * (s.q3 - s.q1)) / s.median);
      }
    if (rel.length) noise.push(`${m.label} ${summarize(rel).median.toFixed(1)}%`);
  }
  lines.push(`Run-to-run noise (median IQR as % of median): ${noise.join(" · ")}`);
  if (COMPARE) {
    lines.push(
      `"beyond noise?": two-sided Mann-Whitney U over the runs, Holm-corrected to 5% across all ${comparisons.length} headline comparisons` +
        ` (the smallest p must be below ${(FAMILY_ALPHA / Math.max(1, comparisons.length)).toPrecision(2)}), and a change of at least 1%.`
    );
    if (minP >= FAMILY_ALPHA / Math.max(1, comparisons.length))
      lines.push(`! With ${RUNS} runs a side no difference can reach that (smallest possible p ${minP.toPrecision(2)}): use --runs 8 or more.`);
  }
  const warned = Object.values(out.scenarios).flatMap((s) => Object.values(s.variants).flatMap((v) => v.runs.flatMap((r) => r.warnings || [])));
  if (warned.length) lines.push(`! ${warned.length} warning(s), e.g. ${warned[0]}: raise --quiet / --batch-quiet if this repeats.`);
  lines.push(`Load average at end ${loadEnd.map((x) => x.toFixed(1)).join(" ")} · took ${meta.durationMin} min`);
  const bad = Object.values(out.scenarios).flatMap((s) => Object.values(s.variants).flatMap((v) => v.invalid));
  if (offHost.length) {
    lines.push(`! requests to another host were aborted: ${[...new Set(offHost)].join(", ")}`);
    exitCode = 1;
  }
  if (bad.length) exitCode = 1;

  mkdirSync(path.join(ROOT, "dist", "bench"), { recursive: true });
  const stamp = meta.date.replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
  const file = path.join(ROOT, "dist", "bench", `bench-${stamp}${COMPARE ? "-compare" : ""}.json`);
  writeFileSync(file, JSON.stringify(out, null, 1) + "\n");
  lines.push(`Raw data: ${path.relative(ROOT, file)}`);
  console.log("\n" + lines.join("\n"));
} catch (e) {
  console.error(`\nbench failed: ${e.stack || e.message}`);
  exitCode = 1;
} finally {
  if (context) await context.close().catch(() => {});
  if (opt.keep) console.error(`kept ${tmp}`);
  else rmSync(tmp, { recursive: true, force: true });
}
process.exit(exitCode);
