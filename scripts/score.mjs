#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { ROOT, readManifest, shippedFiles, stage, stageRef } from "./lib/extension.mjs";
import { SCENARIOS, storageSeed } from "./lib/bench-fixtures.mjs";

const HELP = `Usage: npm run score -- [options]

  --versions <list>  git tags or commits to compare with the working tree (default ${"v1.2.28,v1.2.70,v1.3.5"})
  --runs <n>         measured page loads per version and page (default 5; one more is thrown away)
  --only <list>      parts to run: load, trips, rows, idle, memory, popup (default all; sizes are always read)
  --pages <list>     pages for the load and trips parts: subscriptions, watch, playlist, home, home-feed
  --top <n>          also list the n functions that take most of the working tree's load time
  --write            put the results in docs/BENCHMARKS.md and docs/benchmarks.json

Every version runs in the same browser, one enabled at a time, in turns, on the same generated pages.
Two browsers work side by side, each on a different page.
"Work" is the time a LearnTube function was running, sampled every 0.1 ms. A gap of more than 0.4 ms
between two samples means another program had the processor, so only 0.4 ms of it is counted.
`;
const { values: opt } = parseArgs({
  options: {
    versions: { type: "string", default: "v1.2.28,v1.2.70,v1.3.5" },
    runs: { type: "string", default: "5" },
    only: { type: "string", default: "load,trips,rows,idle,memory,popup" },
    pages: { type: "string", default: "subscriptions,watch,playlist,home,home-feed" },
    top: { type: "string", default: "0" },
    write: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});
if (opt.help) {
  console.log(HELP);
  process.exit(0);
}

const ORIGIN = "https://www.youtube.com";
const STUB = "<!doctype html><title>stub</title>";
const RUNS = Number(opt.runs);
const PARTS = new Set(opt.only.split(","));
const PAGES = opt.pages.split(",");
const PAGE_NAMES = { subscriptions: "Subscriptions", watch: "Lecture page", playlist: "Playlist page", home: "Home", "home-feed": "Home with the feed shown" };
const ROW_CHANGES = 40;
const LOAD_MS = 5500;
const ROWS_MS = 1000;
const TRIP_MS = 1500;
const SAMPLE_US = 100;
const LONGEST_GAP_US = 400;
const NONE = "none";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const middle = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null;
};

const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "learntube-score-")));
const builds = [];
const pages = {};
const errors = {};

async function addBuild(name, put) {
  const dir = path.join(tmp, `build-${builds.length}`);
  mkdirSync(dir);
  await put(dir);
  const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const code = ["content.js", "subscriptions-list.css", "popup.js", "popup.html", "spa-nav.js"];
  const zip = path.join(tmp, `${builds.length}.zip`);
  execFileSync("zip", ["-9", "-r", "-q", "-X", zip, "."], { cwd: dir });
  builds.push({
    name: name || `v${manifest.version}`,
    dir,
    codeKB: code.reduce((sum, f) => sum + statSync(path.join(dir, f)).size, 0) / 1000,
    zipKB: statSync(zip).size / 1000,
  });
}

const browsers = [];

async function openBrowser() {
  const dirs = builds.map((b) => b.dir).join();
  const context = await chromium.launchPersistentContext(path.join(tmp, `profile-${browsers.length}`), {
    channel: "chromium",
    headless: true,
    viewport: { width: 1440, height: 900 },
    args: [
      `--disable-extensions-except=${dirs}`,
      `--load-extension=${dirs}`,
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
    ],
  });
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (!url.startsWith(`${ORIGIN}/`)) return /^https?:/.test(url) ? route.abort() : route.continue();
    if (route.request().resourceType() !== "document") return route.fulfill({ status: 204, body: "" });
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: pages[url] || STUB });
  });
  const admin = context.pages()[0] || (await context.newPage());
  const w = { context, admin, enabled: null };
  browsers.push(w);
  await admin.goto("chrome://extensions/");
  const info = await admin.evaluate(() => globalThis.chrome.developerPrivate.getExtensionsInfo().then((all) => all.map((e) => ({ id: e.id, path: e.path }))));
  for (const b of builds) b.id = info.find((e) => realpathSync(e.path) === b.dir).id;
  return w;
}

async function use(w, build) {
  const id = build === NONE ? null : build.id;
  if (w.enabled === id) return;
  await w.admin.evaluate(
    async ([ids, want]) => {
      for (const x of ids) await globalThis.chrome.management.setEnabled(x, x === want);
    },
    [builds.map((b) => b.id), id]
  );
  w.enabled = id;
}

async function seed(w, build, sc) {
  await use(w, build);
  const tab = await w.context.newPage();
  await tab.goto(`chrome-extension://${build.id}/popup.html`);
  await tab.evaluate(async (s) => {
    const { sync, local } = globalThis.chrome.storage;
    await Promise.all([sync.clear(), local.clear()]);
    await Promise.all([sync.set(s.sync), local.set(s.local)]);
  }, storageSeed(sc));
  await tab.close();
  const settle = await w.context.newPage();
  await settle.goto(`${ORIGIN}/score-setup`);
  await sleep(1500);
  await settle.close();
}

const seedAll = async (w, name) => {
  for (const b of builds) await seed(w, b, SCENARIOS[name]);
};

const metricsOf = async (cdp) => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));

async function untilQuiet(cdp, quietMs) {
  const end = Date.now() + 20000;
  for (let last = -1, since = Date.now(); Date.now() - since < quietMs && Date.now() < end; ) {
    const m = await metricsOf(cdp);
    const busy = m.ScriptDuration + m.RecalcStyleDuration + m.LayoutDuration;
    if (busy !== last) since = Date.now();
    last = busy;
    await sleep(100);
  }
}

async function openTab(w, build, name) {
  await use(w, build);
  const sc = SCENARIOS[name];
  const url = ORIGIN + sc.path;
  pages[url] = sc.page(sc);
  const tab = await w.context.newPage();
  const who = build === NONE ? NONE : build.name;
  tab.on("pageerror", (e) => (errors[who] ||= []).push(`${name}: ${e.message}`));
  const cdp = await w.context.newCDPSession(tab);
  await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: SAMPLE_US });
  return { tab, cdp, sc, url };
}

function ownWork(profile, build, into) {
  const parent = new Map();
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const ours = (id) => byId.get(id).callFrame.url.startsWith(`chrome-extension://${build.id}/`);
  const label = (id) => `${byId.get(id).callFrame.functionName || "(anonymous)"}:${byId.get(id).callFrame.lineNumber + 1}`;
  const spent = new Map();
  profile.samples.forEach((id, i) => spent.set(id, (spent.get(id) || 0) + Math.min(LONGEST_GAP_US, Math.max(0, profile.timeDeltas[i + 1] || 0))));
  let total = 0;
  for (const [id, us] of spent) {
    const names = new Set();
    for (let at = id; at !== undefined; at = parent.get(at)) if (ours(at)) names.add(label(at));
    if (!names.size) continue;
    total += us;
    if (!into) continue;
    names.add(label(id));
    for (const n of names) into[n] = { all: (into[n]?.all || 0) + us, self: into[n]?.self || 0 };
    into[label(id)].self += us;
  }
  return total / 1000;
}

async function workDuring(t, build, fn, into) {
  const before = await metricsOf(t.cdp);
  await t.cdp.send("Profiler.start");
  await fn();
  const { profile } = await t.cdp.send("Profiler.stop");
  const after = await metricsOf(t.cdp);
  const spent = (k) => (after[k] - before[k]) * 1000;
  return { script: build === NONE ? 0 : ownWork(profile, build, into), render: spent("RecalcStyleDuration") + spent("LayoutDuration") };
}

const addRows = (t, k) =>
  t.tab.evaluate(({ container, html }) => {
    const list = globalThis.document.querySelector(container);
    const box = globalThis.document.createElement("template");
    box.innerHTML = html;
    list.insertBefore(box.content, list.querySelector(":scope > ytd-continuation-item-renderer"));
  }, t.sc.batch(t.sc, k));

const leave = () => {
  const { document, history, Event } = globalThis;
  const main = document.querySelector("ytd-watch-flexy:not([hidden]), ytd-browse:not([hidden])");
  globalThis.scoreMain = main;
  globalThis.scoreHref = globalThis.location.href;
  if (!globalThis.scoreAway) {
    const away = (globalThis.scoreAway = document.createElement("ytd-browse"));
    away.setAttribute("page-subtype", "history");
    away.innerHTML = '<div id="primary"><div id="contents"></div></div>';
  }
  document.dispatchEvent(new Event("yt-navigate-start", { bubbles: true }));
  history.pushState({}, "", "/feed/history");
  main.setAttribute("hidden", "");
  main.after(globalThis.scoreAway);
  globalThis.scoreAway.removeAttribute("hidden");
  document.dispatchEvent(new Event("yt-navigate-finish", { bubbles: true }));
};
const back = () => {
  const { document, history, Event } = globalThis;
  document.dispatchEvent(new Event("yt-navigate-start", { bubbles: true }));
  history.pushState({}, "", globalThis.scoreHref);
  globalThis.scoreAway.setAttribute("hidden", "");
  globalThis.scoreMain.removeAttribute("hidden");
  document.dispatchEvent(new Event("yt-navigate-finish", { bubbles: true }));
};

const got = {};
const hot = {};
const note = (build, key, value) => ((got[key] ||= {})[build === NONE ? NONE : build.name] ||= []).push(value);

async function loadRun(w, build, name, keep) {
  const t = await openTab(w, build, name);
  const into = keep && build === builds.at(-1) && Number(opt.top) ? (hot[name] ||= {}) : null;
  const loading = async () => {
    await t.tab.goto(t.url);
    await sleep(LOAD_MS);
  };
  const load = await workDuring(t, build, loading, into);
  const missing = build === NONE ? [] : await t.tab.evaluate((sels) => sels.filter((s) => !globalThis.document.querySelector(s)), t.sc.expect);
  if (missing.length) throw new Error(`${build.name} on ${name}: nothing matches ${missing.join()}`);
  const batch = await workDuring(t, build, async () => {
    await addRows(t, 0);
    await sleep(ROWS_MS);
  });
  let trip = null;
  if (PARTS.has("trips")) {
    const go = async () => {
      await t.tab.evaluate(leave);
      await sleep(500);
      await t.tab.evaluate(back);
      await sleep(TRIP_MS);
    };
    await go();
    trip = await workDuring(t, build, go);
  }
  await t.tab.close();
  if (!keep) return;
  note(build, `${name}.load`, load.script);
  note(build, `${name}.render`, load.render);
  note(build, `${name}.batch`, batch.script);
  if (trip) note(build, `${name}.trip`, trip.script);
}

async function rowChanges(w, build) {
  const t = await openTab(w, build, "subscriptions");
  await t.tab.goto(t.url);
  await untilQuiet(t.cdp, 1500);
  await t.cdp.send("Profiler.startPreciseCoverage", { callCount: true, detailed: false, allowTriggeredUpdates: false });
  for (let n = 0; n < ROW_CHANGES; n++) {
    await t.tab.evaluate((n) => {
      const { document } = globalThis;
      const all = document.querySelectorAll('ytd-browse[page-subtype="subscriptions"] ytd-rich-item-renderer yt-thumbnail-view-model');
      const at = all[(n * 37) % all.length];
      const old = at.querySelector(".score-change");
      if (old) old.remove();
      else at.appendChild(Object.assign(document.createElement("div"), { className: "score-change" }));
    }, n);
    await sleep(250);
  }
  const { result } = await t.cdp.send("Profiler.takePreciseCoverage");
  const calls = result.filter((s) => s.url.endsWith("/content.js")).reduce((sum, s) => sum + s.functions.reduce((x, f) => x + f.ranges[0].count, 0), 0);
  note(build, "rows.calls", calls);
  await t.tab.close();
}

async function idleAndMemory(w, build) {
  const t = await openTab(w, build, "subscriptions");
  await t.tab.goto(t.url);
  await untilQuiet(t.cdp, 1500);
  for (let k = 0; k < t.sc.batches; k++) {
    await addRows(t, k);
    await untilQuiet(t.cdp, 700);
  }
  if (PARTS.has("memory")) {
    for (let i = 0; i < 3; i++) await t.cdp.send("HeapProfiler.collectGarbage");
    note(build, "memory", (await metricsOf(t.cdp)).JSHeapUsedSize / 1048576);
  }
  if (PARTS.has("idle") && build !== NONE) note(build, "idle", (await workDuring(t, build, () => sleep(10000))).script);
  await t.tab.close();
}

async function popupRun(w, build, keep) {
  await use(w, build);
  const tab = await w.context.newPage();
  await tab.setViewportSize({ width: 360, height: 600 });
  tab.on("pageerror", (e) => (errors[build.name] ||= []).push(`popup: ${e.message}`));
  await tab.goto(`chrome-extension://${build.id}/popup.html`);
  const took = await tab.evaluate(() => globalThis.performance.getEntriesByType("navigation")[0].loadEventEnd);
  if (keep) note(build, "popup", took);
  await tab.close();
}

const turns = async (n, list, fn) => {
  for (let i = 0; i < n; i++) for (const b of i % 2 ? [...list].reverse() : list) await fn(b, i);
};

const started = Date.now();
try {
  for (const ref of opt.versions.split(",").filter(Boolean)) await addBuild(ref, (dir) => stageRef(ref, dir));
  await addBuild("", (dir) => stage(dir, readManifest()));
  const mine = builds.at(-1);
  if (builds.slice(0, -1).some((b) => b.name === mine.name)) mine.name = `${mine.name}+`;
  const load = os.loadavg()[0].toFixed(1);
  const jobs = [];
  if (PARTS.has("load"))
    for (const name of PAGES)
      jobs.push([name, (w) => turns(RUNS + 1, [NONE, ...builds], (b, i) => loadRun(w, b, name, i > 0))]);
  if (PARTS.has("rows")) jobs.push(["subscriptions", (w) => turns(1, builds, (b) => rowChanges(w, b))]);
  if (PARTS.has("idle") || PARTS.has("memory")) jobs.push(["subscriptions", (w) => turns(1, [NONE, ...builds], (b) => idleAndMemory(w, b))]);
  const work = async (w) => {
    for (let job; (job = jobs.shift()); ) {
      await seedAll(w, job[0]);
      await job[1](w);
      process.stderr.write(`${job[0]} done, ${jobs.length} waiting\n`);
    }
  };
  const both = [await openBrowser()];
  if (jobs.length > 1) both.push(await openBrowser());
  await Promise.all(both.map(work));
  if (PARTS.has("popup")) {
    if (both[1]) await both[1].context.close();
    jobs.push(["subscriptions", (w) => turns(16, builds, (b, i) => popupRun(w, b, i > 0))]);
    await work(both[0]);
  }

  const names = builds.map((b) => b.name);
  const rows = [];
  const usual = (key) => (n) => middle(got[key]?.[n] || []);
  const beyondBare = (key) => (n) => {
    const x = middle(got[key]?.[n] || []);
    return x === null ? null : Math.max(0, x - middle(got[key][NONE]));
  };
  const row = (what, unit, key, digits, value = usual(key)) => {
    const cells = names.map(value);
    if (cells.some((x) => x !== null)) rows.push({ what, unit, digits, cells: Object.fromEntries(names.map((n, i) => [n, cells[i]])) });
  };
  for (const p of PAGES) row(`${PAGE_NAMES[p]}: LearnTube's work on load`, "ms", `${p}.load`, 1);
  for (const p of PAGES) row(`${PAGE_NAMES[p]}: extra time YouTube's page needs to lay itself out`, "ms", `${p}.render`, 1, beyondBare(`${p}.render`));
  row("Subscriptions: work for 50 more rows", "ms", "subscriptions.batch", 1);
  row("Playlist page: work for 100 more rows", "ms", "playlist.batch", 1);
  for (const p of PAGES) row(`${PAGE_NAMES[p]}: work when you leave and come back`, "ms", `${p}.trip`, 1);
  row("Subscriptions: function calls while YouTube changes 40 rows", "", "rows.calls", 0);
  row("Work while a page sits untouched for 10 s", "ms", "idle", 1);
  row("Memory added to a long Subscriptions page", "MB", "memory", 2, beyondBare("memory"));
  row("Popup: time to open", "ms", "popup", 1);
  row("Size of the code", "KB", "", 0, (n) => builds.find((b) => b.name === n).codeKB);
  row("Zipped package", "KB", "", 0, (n) => builds.find((b) => b.name === n).zipKB);
  row("Script errors during all of this", "", "", 0, (n) => (errors[n] || []).length);

  const show = (r, n) => (r.cells[n] === null ? "—" : `${r.cells[n].toFixed(r.digits).replace(/\B(?=(\d{3})+(?!\d))/g, r.digits ? "" : ",")}${r.unit && ` ${r.unit}`}`);
  const times = (r) => {
    const [first, last] = [r.cells[names[0]], r.cells[names.at(-1)]];
    if (!first || first === last) return "same";
    if (!last) return "none left";
    return first > last ? `${(first / last).toFixed(1)}× less` : `${(last / first).toFixed(1)}× more`;
  };
  const table = [
    `| What | ${names.join(" | ")} | ${names[0]} to ${names.at(-1)} |`,
    `| --- |${" ---: |".repeat(names.length + 1)}`,
    ...rows.map((r) => `| ${r.what} | ${names.map((n) => show(r, n)).join(" | ")} | ${times(r)} |`),
  ].join("\n");
  console.log(`\n${table}\n\n${RUNS} runs each, computer load ${load} at the start, ${((Date.now() - started) / 60000).toFixed(1)} min`);
  for (const [page, list] of Object.entries(hot)) {
    const top = Object.entries(list).sort((a, b) => b[1].all - a[1].all).slice(0, Number(opt.top));
    console.log(`\n${page}, ms per load (with what it calls / alone):`);
    for (const [f, t] of top) console.log(`  ${(t.all / 1000 / RUNS).toFixed(2).padStart(7)} ${(t.self / 1000 / RUNS).toFixed(2).padStart(7)}  ${f}`);
  }
  for (const [n, list] of Object.entries(errors)) console.log(`errors in ${n}: ${[...new Set(list)].join("; ")}`);
  if (opt.write) {
    const doc = path.join(ROOT, "docs", "BENCHMARKS.md");
    const day = new Date().toISOString().slice(0, 10);
    const stamp = `Measured on ${day}: ${os.cpus()[0].model}, ${RUNS} runs of each page, every version in turns.`;
    const text = readFileSync(doc, "utf8").replace(/(<!-- score -->)[\s\S]*(<!-- \/score -->)/, (_, a, b) => `${a}\n${stamp}\n\n${table}\n${b}`);
    writeFileSync(doc, text);
    writeFileSync(path.join(ROOT, "docs", "benchmarks.json"), JSON.stringify({ day, runs: RUNS, files: shippedFiles().length, rows, raw: got }, null, 1) + "\n");
  }
  if (Object.keys(errors).some((n) => n === mine.name)) process.exitCode = 1;
} finally {
  for (const w of browsers) await w.context.close().catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
}
