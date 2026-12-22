#!/usr/bin/env node
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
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
const { values: opts } = parseArgs({
  options: {
    scenario: { type: "string", default: Object.keys(SCENARIOS).join() },
    top: { type: "string", default: "0" },
    json: { type: "string" },
    check: { type: "boolean", default: false },
  },
});

function installCounters() {
  const n = { lookups: 0, measures: 0, writes: 0 };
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
  const { Element, HTMLElement, Document } = globalThis;
  ["querySelector", "querySelectorAll", "closest", "matches"].forEach((k) => wrapCall(Element.prototype, k, "lookups"));
  ["querySelector", "querySelectorAll"].forEach((k) => wrapCall(Document.prototype, k, "lookups"));
  ["getBoundingClientRect", "getClientRects", "scrollIntoView"].forEach((k) => wrapCall(Element.prototype, k, "measures"));
  ["clientWidth", "clientHeight", "scrollTop", "scrollHeight"].forEach((k) => wrapGet(Element.prototype, k, "measures"));
  ["offsetWidth", "offsetHeight", "offsetTop", "offsetParent"].forEach((k) => wrapGet(HTMLElement.prototype, k, "measures"));
  ["setAttribute", "removeAttribute", "toggleAttribute"].forEach((k) => wrapCall(Element.prototype, k, "writes"));
  globalThis.learntubeCounts = n;
}

const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "learntube-count-")));
const ext = path.join(tmp, "extension");
mkdirSync(ext);
const shipped = stage(ext, readManifest());
const script = path.join(ext, "content.js");
const prefix = `(${installCounters})();`;
writeFileSync(script, prefix + readFileSync(script, "utf8"));

const pages = {};
const context = await chromium.launchPersistentContext(path.join(tmp, "profile"), {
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
const results = {};
const hot = {};
const rules = {};
try {
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (!url.startsWith(`${ORIGIN}/`)) return /^https?:/.test(url) ? route.abort() : route.continue();
    if (route.request().resourceType() !== "document") return route.fulfill({ status: 204, body: "" });
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: pages[url] || STUB });
  });
  const admin = context.pages()[0] || (await context.newPage());
  await admin.goto("chrome://extensions/");
  const id = await admin.evaluate(() =>
    globalThis.chrome.developerPrivate.getExtensionsInfo().then((all) => all[0].id)
  );
  const store = await context.newPage();
  await store.goto(`chrome-extension://${id}/popup.html`);

  for (const name of opts.scenario.split(",")) {
    const sc = SCENARIOS[name];
    const url = ORIGIN + sc.path;
    pages[url] = sc.page(sc);
    await store.evaluate(async (s) => {
      await Promise.all([globalThis.chrome.storage.sync.clear(), globalThis.chrome.storage.local.clear()]);
      await Promise.all([globalThis.chrome.storage.sync.set(s.sync), globalThis.chrome.storage.local.set(s.local)]);
    }, storageSeed(sc));
    const tab = await context.newPage();
    const cdp = await context.newCDPSession(tab);
    const worlds = [];
    cdp.on("Runtime.executionContextCreated", ({ context: c }) => c.origin === `chrome-extension://${id}` && worlds.push(c.id));
    await cdp.send("Runtime.enable");
    await cdp.send("Performance.enable");
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.startPreciseCoverage", { callCount: true, detailed: true, allowTriggeredUpdates: false });
    const quiet = async () => {
      let last = "";
      let same = 0;
      for (let i = 0; i < 150 && same < 12; i++) {
        await tab.waitForTimeout(100);
        const now = JSON.stringify(
          (await cdp.send("Runtime.evaluate", { contextId: worlds.at(-1), expression: "JSON.stringify(learntubeCounts)", returnByValue: true })).result.value
        );
        same = now === last ? same + 1 : 0;
        last = now;
      }
      return JSON.parse(JSON.parse(last));
    };
    const steps = async () => {
      const { result } = await cdp.send("Profiler.takePreciseCoverage");
      let total = 0;
      for (const s of result.filter((r) => r.url.endsWith("/content.js"))) {
        for (const f of s.functions) {
          if (f.ranges[0].endOffset <= prefix.length) continue;
          const here = f.ranges.reduce((sum, r) => sum + r.count, 0);
          total += here;
          const key = f.functionName || `(offset ${f.ranges[0].startOffset - prefix.length})`;
          (hot[name] ||= {})[key] = (hot[name][key] || 0) + here;
        }
      }
      return { steps: total };
    };
    let tries = 0;
    cdp.on("Tracing.dataCollected", ({ value }) => {
      for (const e of value.filter((x) => x.name === "SelectorStats"))
        for (const t of e.args.selector_stats?.selector_timings || [])
          if (/yt-?rework|ytr-/.test(t.selector)) {
            tries += t.match_attempts;
            (rules[name] ||= {})[t.selector] = (rules[name]?.[t.selector] || 0) + t.match_attempts;
          }
    });
    await cdp.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["disabled-by-default-blink.debug"] } });
    await tab.goto(url);
    for (const sel of sc.expect) await tab.waitForSelector(sel, { state: "attached", timeout: 20000 });
    const load = { ...(await quiet()), ...(await steps()) };
    const nodes = await tab.evaluate(
      () => globalThis.document.querySelectorAll('[class*="ytr-"], [class*="ytr-"] *, [id^="yt-rework"], [id^="yt-rework"] *, [id^="ytr-"], [id^="ytr-"] *').length
    );
    for (let k = 0; k < sc.batches; k++) {
      const b = sc.batch(sc, k);
      await tab.evaluate(({ container, html }) => globalThis.document.querySelector(container).insertAdjacentHTML("beforeend", html), b);
      await quiet();
    }
    const after = { ...(await quiet()), ...(await steps()) };
    const traced = new Promise((resolve) => cdp.once("Tracing.tracingComplete", resolve));
    await cdp.send("Tracing.end");
    await traced;
    const per = (k) => Math.round((k === "steps" ? after[k] : after[k] - load[k]) / sc.batches);
    results[name] = {
      load: load.steps,
      lookups: load.lookups,
      measures: load.measures,
      writes: load.writes,
      elements: nodes,
      batch: per("steps"),
      batchLookups: per("lookups"),
      batchMeasures: per("measures"),
      styleTries: tries,
    };
    await tab.close();
  }
} finally {
  await context.close();
  rmSync(tmp, { recursive: true, force: true });
}

const kb = (rel) => Math.round((statSync(path.join(ROOT, rel)).size / 1024) * 10) / 10;
const zipped = shipped.filter((f) => !f.endsWith(".png")).reduce((n, f) => n + gzipSync(readFileSync(path.join(ROOT, f))).length, 0);
results.size = { content: kb("content.js"), css: kb("subscriptions-list.css"), gzip: Math.round((zipped / 1024) * 10) / 10 };

console.table(Object.fromEntries(Object.entries(results).filter(([k]) => k !== "size")));
console.log("KB:", results.size);
if (Number(opts.top))
  for (const [name, fns] of [...Object.entries(hot), ...Object.entries(rules)])
    console.log(`\n${name}:`, Object.entries(fns).sort((a, b) => b[1] - a[1]).slice(0, Number(opts.top)).map(([f, n]) => `${n} ${f}`).join("\n  "));
if (opts.json) writeFileSync(opts.json, JSON.stringify(results, null, 2) + "\n");

if (opts.check) {
  const limits = JSON.parse(readFileSync(TARGETS, "utf8"));
  const over = Object.entries(limits).flatMap(([group, rows]) =>
    Object.entries(rows)
      .filter(([k, limit]) => results[group] && results[group][k] > limit)
      .map(([k, limit]) => `${group} ${k}: ${results[group][k]} is over its limit of ${limit}`)
  );
  over.forEach((line) => console.log(`  FAIL ${line}`));
  if (over.length) process.exitCode = 1;
  else console.log("All counts are within their limits.");
}
