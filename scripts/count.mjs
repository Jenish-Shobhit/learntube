#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { ROOT, readManifest, stage } from "./lib/extension.mjs";
import { SCENARIOS, storageSeed } from "./lib/bench-fixtures.mjs";

const ORIGIN = "https://www.youtube.com";
const STUB = "<!doctype html><title>stub</title>";
const TARGETS = path.join(ROOT, "scripts/count-targets.json");
const BASELINE = path.join(ROOT, "scripts/count-baseline.json");
const POPUP = "popup";
const LOAD_MS = 5000;
const IDLE_MS = 3000;
const TRIPS = 3;
const { values: opts } = parseArgs({
  options: {
    scenario: { type: "string", default: [...Object.keys(SCENARIOS), POPUP].join() },
    runs: { type: "string", default: "1" },
    workers: { type: "string", default: "2" },
    from: { type: "string", default: ROOT },
    plain: { type: "boolean", default: false },
    top: { type: "string", default: "0" },
    json: { type: "string" },
    check: { type: "boolean", default: false },
  },
});

function installCounters() {
  const n = { lookups: 0, measures: 0, writes: 0, wakeups: 0, storage: 0, stored: 0 };
  const wrapCall = (proto, name, kind) => {
    const own = proto[name];
    proto[name] = function (...args) {
      n[kind]++;
      return own.apply(this, args);
    };
  };
  const wrapGet = (proto, name, kind) => {
    const d = Object.getOwnPropertyDescriptor(proto, name);
    Object.defineProperty(proto, name, {
      ...d,
      get() {
        n[kind]++;
        return d.get.call(this);
      },
    });
  };
  const wake = (fn) =>
    typeof fn !== "function"
      ? fn
      : function (...args) {
          n.wakeups++;
          return fn.apply(this, args);
        };
  const { Element, HTMLElement, Document, chrome } = globalThis;
  ["querySelector", "querySelectorAll", "closest", "matches"].forEach((k) => wrapCall(Element.prototype, k, "lookups"));
  ["querySelector", "querySelectorAll"].forEach((k) => wrapCall(Document.prototype, k, "lookups"));
  ["getBoundingClientRect", "getClientRects", "scrollIntoView"].forEach((k) => wrapCall(Element.prototype, k, "measures"));
  ["clientWidth", "clientHeight", "scrollTop", "scrollHeight"].forEach((k) => wrapGet(Element.prototype, k, "measures"));
  ["offsetWidth", "offsetHeight", "offsetTop", "offsetParent"].forEach((k) => wrapGet(HTMLElement.prototype, k, "measures"));
  ["setAttribute", "removeAttribute", "toggleAttribute"].forEach((k) => wrapCall(Element.prototype, k, "writes"));
  for (const k of ["setTimeout", "setInterval", "requestAnimationFrame", "requestIdleCallback"]) {
    const own = globalThis[k];
    globalThis[k] = (fn, ...rest) => own.call(globalThis, wake(fn), ...rest);
  }
  for (const k of ["MutationObserver", "ResizeObserver", "IntersectionObserver"]) {
    const Own = globalThis[k];
    globalThis[k] = class extends Own {
      constructor(fn, ...rest) {
        super(wake(fn), ...rest);
      }
    };
  }
  for (const area of [chrome.storage.local, chrome.storage.sync])
    for (const k of ["get", "set", "remove"]) {
      const own = area[k];
      area[k] = (...args) => {
        n.storage++;
        if (k === "set") n.stored += JSON.stringify(args[0]).length;
        return own.apply(area, args);
      };
    }
  globalThis.learntubeCounts = n;
}

const manifest = readManifest();
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "learntube-count-")));
const ext = path.join(tmp, "extension");
mkdirSync(ext);
const shipped = stage(ext, manifest);
if (opts.from !== ROOT)
  for (const rel of shipped) if (existsSync(path.join(opts.from, rel))) copyFileSync(path.join(opts.from, rel), path.join(ext, rel));
if (opts.plain) for (const rel of ["content.js", "spa-nav.js", "subscriptions-list.css"]) writeFileSync(path.join(ext, rel), "");
const kbOf = (bytes) => Math.round((bytes / 1024) * 10) / 10;
const size = {
  content: kbOf(statSync(path.join(ext, "content.js")).size),
  css: kbOf(statSync(path.join(ext, "subscriptions-list.css")).size),
  gzip: kbOf(shipped.filter((f) => /\.(js|css|html)$/.test(f)).reduce((sum, f) => sum + gzipSync(readFileSync(path.join(ext, f))).length, 0)),
};
const prefix = `(${installCounters})();`;
for (const rel of ["content.js", "popup.js"]) writeFileSync(path.join(ext, rel), prefix + readFileSync(path.join(ext, rel), "utf8"));

const hot = {};
const rules = {};
const bump = (into, name, key, by) => {
  const group = (into[name] ||= {});
  group[key] = (group[key] || 0) + by;
};

async function openBrowser(k) {
  const pages = {};
  const context = await chromium.launchPersistentContext(path.join(tmp, `profile-${k}`), {
    channel: "chromium",
    headless: true,
    viewport: { width: 1440, height: 900 },
    args: [
      `--disable-extensions-except=${ext}`,
      `--load-extension=${ext}`,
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
  await admin.goto("chrome://extensions/");
  const id = await admin.evaluate(() => globalThis.chrome.developerPrivate.getExtensionsInfo().then((all) => all[0].id));
  const store = await context.newPage();
  await store.goto(`chrome-extension://${id}/icons/icon-16.png`);
  return { context, pages, id, admin: store };
}

async function seedStorage(browser, sc) {
  const seeder = await browser.context.newPage();
  await seeder.goto(`chrome-extension://${browser.id}/popup.html`);
  await seeder.evaluate(async (s) => {
    await Promise.all([globalThis.chrome.storage.sync.clear(), globalThis.chrome.storage.local.clear()]);
    await Promise.all([globalThis.chrome.storage.sync.set(s.sync), globalThis.chrome.storage.local.set(s.local)]);
  }, storageSeed(sc));
  await seeder.close();
}

async function meter(browser, tab, name, file) {
  const cdp = await browser.context.newCDPSession(tab);
  const worlds = [];
  cdp.on("Runtime.executionContextCreated", ({ context: c }) => c.origin === `chrome-extension://${browser.id}` && !/playwright/.test(c.name) && worlds.push(c.id));
  await cdp.send("Runtime.enable");
  await cdp.send("Performance.enable");
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.startPreciseCoverage", { callCount: true, detailed: true, allowTriggeredUpdates: false });
  const zero = { lookups: 0, measures: 0, writes: 0, wakeups: 0, storage: 0, stored: 0 };
  const counts = async () => {
    if (opts.plain || !worlds.length) return { ...zero };
    const { result } = await cdp.send("Runtime.evaluate", { contextId: worlds.at(-1), expression: "JSON.stringify(learntubeCounts)", returnByValue: true });
    if (!result.value) throw new Error(`${name}: LearnTube's counters are missing (${JSON.stringify(result)}; ${worlds.length} worlds)`);
    return JSON.parse(result.value);
  };
  const stepsNow = async () => {
    const { result } = await cdp.send("Profiler.takePreciseCoverage");
    let total = 0;
    for (const s of result.filter((r) => r.url.startsWith("chrome-extension://"))) {
      const skip = s.url.endsWith(file) ? prefix.length : 0;
      for (const f of s.functions) {
        if (f.ranges[0].endOffset <= skip) continue;
        const here = f.ranges.reduce((sum, r) => sum + r.count, 0);
        total += here;
        bump(hot, name, f.functionName || `(offset ${f.ranges[0].startOffset - skip})`, here);
      }
    }
    return total;
  };
  let last = await counts();
  const phase = async () => {
    const now = await counts();
    const out = { steps: await stepsNow() };
    for (const k of Object.keys(zero)) out[k] = now[k] - last[k];
    last = now;
    return out;
  };
  const quiet = async (same = 6, tries = 80) => {
    let before = "";
    for (let i = 0, held = 0; i < tries && held < same; i++) {
      await tab.waitForTimeout(100);
      const c = await counts();
      const now = [c.lookups, c.measures, c.writes].join();
      held = now === before ? held + 1 : 0;
      before = now;
    }
  };
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  const kept = async () => {
    for (let i = 0; i < 2; i++) await cdp.send("HeapProfiler.collectGarbage");
    return metrics();
  };
  return { cdp, phase, quiet, metrics, kept, reset: () => (last = { ...zero }) };
}

const forcedByUs = (e) => /chrome-extension:/.test(JSON.stringify([e.args.beginData?.stackTrace, e.args.data?.stackTrace, e.args.stackTrace]));

function traceRender(cdp, name, sum) {
  cdp.on("Tracing.dataCollected", ({ value }) => {
    for (const e of value) {
      if (e.name === "Layout" && forcedByUs(e)) sum.forcedLayouts++;
      if (e.name === "UpdateLayoutTree" && forcedByUs(e)) sum.forcedStyles++;
      if (e.name !== "SelectorStats") continue;
      for (const t of e.args.selector_stats?.selector_timings || [])
        if (/yt-?rework|ytr-/.test(t.selector)) {
          sum.styleTries += t.match_attempts;
          bump(rules, name, t.selector, t.match_attempts);
        }
    }
  });
}

const spa = {
  leave() {
    const { document, history, Event } = globalThis;
    const main = document.querySelector("ytd-watch-flexy:not([hidden]), ytd-browse:not([hidden])");
    globalThis.benchMain = main;
    globalThis.benchHref = globalThis.location.href;
    if (!globalThis.benchAway) {
      const away = (globalThis.benchAway = document.createElement("ytd-browse"));
      away.setAttribute("page-subtype", "history");
      away.innerHTML = '<div id="primary"><div id="contents"></div></div>';
    }
    document.dispatchEvent(new Event("yt-navigate-start", { bubbles: true }));
    history.pushState({}, "", "/feed/history");
    main.setAttribute("hidden", "");
    main.after(globalThis.benchAway);
    globalThis.benchAway.removeAttribute("hidden");
    document.dispatchEvent(new Event("yt-navigate-finish", { bubbles: true }));
  },
  back() {
    const { document, history, Event } = globalThis;
    document.dispatchEvent(new Event("yt-navigate-start", { bubbles: true }));
    history.pushState({}, "", globalThis.benchHref);
    globalThis.benchAway.setAttribute("hidden", "");
    globalThis.benchMain.removeAttribute("hidden");
    document.dispatchEvent(new Event("yt-navigate-finish", { bubbles: true }));
  },
  async play() {
    const { document, Event } = globalThis;
    const player = document.getElementById("movie_player");
    const video = document.querySelector("video");
    const bar = document.querySelector(".ytp-progress-bar");
    player.classList.replace("paused-mode", "playing-mode");
    if (video) video.dispatchEvent(new Event("play"));
    for (let i = 0; i < 40; i++) {
      bar.setAttribute("aria-valuenow", String(i));
      bar.style.setProperty("--played", i / 40);
      player.classList.toggle("ytp-autohide", i % 10 < 5);
      if (video) video.dispatchEvent(new Event("timeupdate"));
      await new Promise((r) => setTimeout(r, 50));
    }
  },
};

async function runPopup(browser) {
  await seedStorage(browser, SCENARIOS.home);
  const tab = await browser.context.newPage();
  const m = await meter(browser, tab, POPUP, "popup.js");
  await tab.goto(`chrome-extension://${browser.id}/popup.html`);
  await tab.waitForTimeout(800);
  const load = await m.phase();
  await tab.close();
  return { load: load.steps, lookups: load.lookups, writes: load.writes, storage: load.storage };
}

async function runPage(browser, name) {
  const sc = SCENARIOS[name];
  const url = ORIGIN + sc.path;
  browser.pages[url] = sc.page(sc);
  await seedStorage(browser, sc);
  const tab = await browser.context.newPage();
  const m = await meter(browser, tab, name, "content.js");
  const sum = { forcedLayouts: 0, forcedStyles: 0, styleTries: 0 };
  traceRender(m.cdp, name, sum);
  await m.cdp.send("Tracing.start", {
    transferMode: "ReportEvents",
    traceConfig: { includedCategories: ["disabled-by-default-blink.debug", "devtools.timeline", "disabled-by-default-devtools.timeline.stack"] },
  });
  const began = Date.now();
  await tab.goto(url);
  if (!opts.plain) for (const sel of sc.expect) await tab.waitForSelector(sel, { state: "attached", timeout: 20000 });
  await tab.waitForTimeout(Math.max(0, LOAD_MS - (Date.now() - began)));
  await m.quiet();
  const load = await m.phase();
  const elements = await tab.evaluate(
    () => globalThis.document.querySelectorAll('[class*="ytr-"], [class*="ytr-"] *, [id^="yt-rework"], [id^="yt-rework"] *, [id^="ytr-"], [id^="ytr-"] *').length
  );
  for (let k = 0; k < sc.batches; k++) {
    await tab.evaluate(({ container, html }) => globalThis.document.querySelector(container).insertAdjacentHTML("beforeend", html), sc.batch(sc, k));
    await m.quiet();
  }
  const batch = await m.phase();
  await tab.waitForTimeout(IDLE_MS);
  const idle = await m.phase();
  await tab.mouse.move(500, 300);
  for (let i = 0; i < 10; i++) {
    await tab.mouse.wheel(0, 400);
    await tab.mouse.move(400 + i * 40, 250 + i * 30, { steps: 2 });
    await tab.keyboard.press("Shift");
    await tab.waitForTimeout(60);
  }
  await m.quiet(4);
  const input = await m.phase();
  let playing = null;
  if (name === "watch") {
    await tab.evaluate(spa.play);
    playing = await m.phase();
  }
  const trip = async () => {
    await tab.evaluate(spa.leave);
    await tab.waitForTimeout(600);
    await tab.evaluate(spa.back);
    await tab.waitForTimeout(1200);
  };
  await trip();
  await m.phase();
  const before = await m.kept();
  for (let i = 0; i < TRIPS; i++) await trip();
  const nav = await m.phase();
  const after = await m.kept();
  const traced = new Promise((resolve) => m.cdp.once("Tracing.tracingComplete", resolve));
  await m.cdp.send("Tracing.end");
  await traced;
  await tab.close();
  return {
    load: load.steps,
    lookups: load.lookups,
    measures: load.measures,
    writes: load.writes,
    wakeups: load.wakeups,
    storage: load.storage,
    storedKB: Math.round((load.stored + batch.stored + idle.stored + nav.stored) / 1024),
    elements,
    batch: Math.round(batch.steps / sc.batches),
    batchLookups: Math.round(batch.lookups / sc.batches),
    batchWakeups: Math.round(batch.wakeups / sc.batches),
    idle: idle.steps,
    idleWakeups: idle.wakeups,
    input: input.steps,
    inputMeasures: input.measures,
    ...(playing && { playing: playing.steps, playingWakeups: playing.wakeups }),
    pageChange: Math.round(nav.steps / TRIPS),
    pageChangeLookups: Math.round(nav.lookups / TRIPS),
    pageChangeWrites: Math.round(nav.writes / TRIPS),
    pageChangeWakeups: Math.round(nav.wakeups / TRIPS),
    leftNodes: Math.max(0, Math.round((after.Nodes - before.Nodes) / TRIPS)),
    leftListeners: Math.max(0, Math.round((after.JSEventListeners - before.JSEventListeners) / TRIPS)),
    heapKB: Math.round(after.JSHeapUsedSize / 1024),
    ...sum,
  };
}

const names = opts.scenario.split(",");
const jobs = Array.from({ length: Number(opts.runs) }, () => names).flat();
const all = Object.fromEntries(names.map((n) => [n, []]));
const work = async (k) => {
  const browser = await openBrowser(k);
  try {
    for (let name; (name = jobs.shift()); ) all[name].push(name === POPUP ? await runPopup(browser) : await runPage(browser, name));
  } finally {
    await browser.context.close();
  }
};
try {
  await Promise.all(Array.from({ length: Math.min(Number(opts.workers), jobs.length) }, (_, k) => work(k)));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const pick = (fn) =>
  Object.fromEntries(names.map((n) => [n, Object.fromEntries(Object.keys(all[n][0]).map((k) => [k, fn(all[n].map((r) => r[k]))]))]));
const usual = pick(middle);
const worst = pick((list) => Math.max(...list));
const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : {};
for (const n of names) {
  const was = baseline[n] || {};
  console.log(`\n${n}`);
  console.table(
    Object.fromEntries(
      Object.keys(usual[n]).map((k) => [
        k,
        { "v1.3.0": was[k] ?? "", usual: usual[n][k], worst: worst[n][k], "times less": was[k] ? Math.round((was[k] / Math.max(1, worst[n][k])) * 10) / 10 : "" },
      ])
    )
  );
}
console.log("KB:", size);
if (Number(opts.top))
  for (const [name, fns] of [...Object.entries(hot), ...Object.entries(rules)])
    console.log(`\n${name}:`, Object.entries(fns).sort((a, b) => b[1] - a[1]).slice(0, Number(opts.top)).map(([f, n]) => `${n} ${f}`).join("\n  "));
if (opts.json) writeFileSync(opts.json, JSON.stringify({ usual, worst, all, size }, null, 2) + "\n");

if (opts.check) {
  const limits = JSON.parse(readFileSync(TARGETS, "utf8"));
  const got = { ...worst, size };
  const over = Object.entries(limits).flatMap(([group, rows]) =>
    Object.entries(rows)
      .filter(([k, limit]) => got[group] && got[group][k] > limit)
      .map(([k, limit]) => `${group} ${k}: ${got[group][k]} is over its limit of ${limit}`)
  );
  over.forEach((line) => console.log(`  FAIL ${line}`));
  if (over.length) process.exitCode = 1;
  else console.log("All counts are within their limits.");
}
