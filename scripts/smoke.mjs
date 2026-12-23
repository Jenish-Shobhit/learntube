#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { readManifest, stage, stageZip } from "./lib/extension.mjs";

const ORIGIN = "https://www.youtube.com";
const STUB =
  '<!doctype html><html><head><meta charset="utf-8"><title>stub</title></head>' +
  "<body><ytd-app></ytd-app></body></html>";
const ROUTES = [
  "/",
  "/feed/subscriptions",
  "/watch?v=aaaaaaaaaaa",
  "/watch?v=aaaaaaaaaaa&list=PLaaaaaaaaaaaaaaaa",
  "/playlist?list=PLaaaaaaaaaaaaaaaa",
  "/results?search_query=lecture",
  "/shorts/aaaaaaaaaaa",
  "/@channel/videos",
];
const SAVED_VIDEO = "smokevideo1";
const SAVED_TITLE = "Smoke lecture";
const stubPage = (body) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>stub</title></head><body><ytd-app>${body}</ytd-app></body></html>`;
const SUBS_STUB = stubPage(
  '<ytd-browse page-subtype="subscriptions"><div id="primary"><ytd-rich-grid-renderer><div id="contents">' +
    '<ytd-rich-item-renderer><div id="content"><yt-lockup-view-model><div class="yt-lockup-view-model">' +
    `<a class="yt-lockup-view-model__content-image" href="/watch?v=${SAVED_VIDEO}">thumbnail</a>` +
    '<div class="yt-lockup-view-model__metadata"><yt-lockup-metadata-view-model class="yt-lockup-metadata-view-model">' +
    '<div class="yt-lockup-metadata-view-model__text-container">' +
    `<h3><a class="yt-lockup-metadata-view-model__title" href="/watch?v=${SAVED_VIDEO}">${SAVED_TITLE}</a></h3>` +
    '<div class="yt-lockup-metadata-view-model__metadata"><yt-content-metadata-view-model>' +
    '<div><span><a href="/@smokechannel">Smoke Channel</a></span></div></yt-content-metadata-view-model></div>' +
    "</div></yt-lockup-metadata-view-model></div></div></yt-lockup-view-model></div></ytd-rich-item-renderer>" +
    "</div></ytd-rich-grid-renderer></div></ytd-browse>"
);
const HOME_STUB = stubPage('<ytd-browse page-subtype="home"><div id="primary"></div></ytd-browse>');
const COURSE_LIST = "PLsmokecourse0001";
const COURSE_ORDER = [3, 2, 1, 4];
const lectureId = (n) => `smokelect0${n}`;
const COURSE_STUB = stubPage('<ytd-browse page-subtype="home"><div id="primary"></div></ytd-browse>').replace(
  "<ytd-app>",
  '<ytd-app><ytd-topbar-logo-renderer><a id="logo" href="/"><div hidden><ytd-logo></ytd-logo></div>' +
    "<ytd-yoodle-renderer>doodle</ytd-yoodle-renderer></a></ytd-topbar-logo-renderer>"
);
const railButton = (name, path) =>
  `<toggle-button-view-model data-rail="${name}"><button>${name}<svg><path d="${path}"></path></svg></button></toggle-button-view-model>`;
const LECTURE_STUB = stubPage(
  '<ytd-watch-flexy show-fixed-side-menu><div id="columns"><div id="movie_player"><video></video></div><div id="below"></div>' +
    '<div id="secondary"><div id="secondary-inner"><div id="panels"><ytd-engagement-panel-section-list-renderer target-id="engagement-panel-searchable-transcript"' +
    ' visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN">transcript</ytd-engagement-panel-section-list-renderer></div>' +
    '<div id="chat-container"><ytd-live-chat-frame collapsed>chat</ytd-live-chat-frame></div></div></div></div>' +
    '<div id="fixed-side-menu">' +
    railButton("description", "M12 1") +
    railButton("comments", "M1 6a4 4 0 014-4h14a4 4 0 014 4v10") +
    railButton("videos", "M21 3H3a2 2 0 00-2 2v14a2 2 0 002 2h18") +
    railButton("playlist", "M16 15.395a.5.5 0 01.762-.426L22.5 18.5") +
    "</div></ytd-watch-flexy>"
);
const smokeChannel = (name) => ({ handle: `@smoke${name}`, id: `UCsmoke${name}`.padEnd(24, "0") });
const BOTH = smokeChannel("both");
const OLD = smokeChannel("old");
const PAIR = smokeChannel("pair");
const NUM = smokeChannel("num");
const LINK = smokeChannel("link");
const NEWCAP = smokeChannel("newcap");
const ROOM = smokeChannel("room");
const MOVED = smokeChannel("moved");
const FOO = smokeChannel("foo");
const BAR = smokeChannel("bar");
const POP = smokeChannel("pop");
const itemBytes = (b) =>
  9 + Object.entries(b).reduce((n, [k, v], i) => n + (i ? 1 : 0) + k.length + 3 + (typeof v === "number" ? v.toExponential().length : v.length + 2), 0);
const pairedFill = (prefix, count, from) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`@${prefix}${String(i).padStart(6, "0")}`, `${from + i * 7919} UC${prefix}${String(i).padStart(20 - prefix.length, "0")}`]));
const OTHER = smokeChannel("other");
const ROW_DATA_SCRIPT =
  "<script>Object.defineProperty(HTMLElement.prototype, 'rawProps', { get() { const d = this.dataset;" +
  " if (!d.chid) return undefined; const browseEndpoint = d.base ? { browseId: d.chid, canonicalBaseUrl: d.base } : { browseId: d.chid };" +
  " return { data: () => ({ contentId: d.vid, metadata: { lockupMetadataViewModel: { image: { decoratedAvatarViewModel:" +
  " { rendererContext: { commandContext: { onTap: { innertubeCommand: { browseEndpoint } } } } } } } } }) }; } });" +
  "window.asked = []; document.addEventListener('yt-rework:channels', () => { document.querySelectorAll('[data-ytr-ask]').forEach((l) => window.asked.push(l.dataset.vid)); });" +
  "document.addEventListener('click', (e) => { if (!e.target.closest('button.menu')) return;" +
  " document.querySelector('ytd-popup-container').innerHTML = '<tp-yt-iron-dropdown style=\"display:block;position:fixed;top:0;left:0;width:240px;height:60px\">" +
  "<ytd-menu-popup-renderer><div id=\"items\"><ytd-menu-service-item-renderer>Not interested</ytd-menu-service-item-renderer></div></ytd-menu-popup-renderer></tp-yt-iron-dropdown>'; });</script>";
const channelRow = (vid, channel, kind, noData) => {
  const href = kind === "id" ? `/channel/${channel.id}` : `/${channel.handle}`;
  const link = kind === "none" ? "" : `<a href="${href}">${channel.handle}</a>`;
  const base = kind === "id" ? "" : ` data-base="/${channel.handle}"`;
  const data = noData ? "" : ` data-chid="${channel.id}"${base}`;
  return (
    `<ytd-rich-item-renderer data-row="${vid}"><div id="content"><yt-lockup-view-model data-vid="${vid}"${data}>` +
    `<div class="yt-lockup-view-model"><a class="yt-lockup-view-model__content-image" href="/watch?v=${vid}">thumbnail</a>` +
    `<div class="yt-lockup-view-model__metadata"><div class="yt-lockup-metadata-view-model__metadata">${link}</div>` +
    '<button class="menu" aria-label="More actions">⋮</button></div></div></yt-lockup-view-model></div></ytd-rich-item-renderer>'
  );
};
const hashtagStub = (rows) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>stub</title>${ROW_DATA_SCRIPT}</head><body><ytd-app>` +
  `<ytd-browse page-subtype="hashtag"><ytd-rich-grid-renderer><div id="contents">${rows.join("")}</div></ytd-rich-grid-renderer></ytd-browse>` +
  "</ytd-app><ytd-popup-container></ytd-popup-container></body></html>";
const MASTER_CLASS = "yt-rework";
const MASTER_TOGGLE = "#master-toggle";
const TIMEOUT = 15_000;

const { values: options } = parseArgs({ options: { zip: { type: "string" } } });
const manifest = readManifest();
const problems = [];
const ok = (msg) => console.log(`  ok  ${msg}`);
const problem = (msg) => {
  if (problems.includes(msg)) return;
  problems.push(msg);
  console.log(`  FAIL ${msg}`);
};

const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "learntube-smoke-")));
const extensionDir = path.join(tmp, "extension");
const profileDir = path.join(tmp, "profile");
let context;

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

function idFromPath(dir) {
  const hex = sha256(dir).slice(0, 32);
  return [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
}

async function extensionInfo(page) {
  if (!page.url().startsWith("chrome://extensions")) await page.goto("chrome://extensions/");
  return page.evaluate(async (name) => {
    const dev = chrome.developerPrivate;
    if (!dev) return null;
    const all = await dev.getExtensionsInfo({ includeDisabled: true, includeTerminated: true });
    const info = all.find((e) => e.name === name);
    if (!info) return { missing: true, loaded: all.map((e) => e.name) };
    const text = (list) => (list || []).map((e) => e.message || String(e));
    return {
      id: info.id,
      version: info.version,
      state: info.state,
      collecting: !!(info.errorCollection && info.errorCollection.isActive),
      installWarnings: info.installWarnings || [],
      manifestErrors: text(info.manifestErrors),
      runtimeErrors: text(info.runtimeErrors),
    };
  }, manifest.name);
}

async function collectErrors(page, id) {
  await page.evaluate(async (extensionId) => {
    const dev = chrome.developerPrivate;
    await dev.updateProfileConfiguration({ inDeveloperMode: true });
    await dev.updateExtensionConfiguration({ extensionId, errorCollection: true });
    await dev.reload(extensionId, { failQuietly: true });
  }, id);
  for (let i = 0; i < 50; i++) {
    const info = await extensionInfo(page);
    if (info && !info.missing && info.state === "ENABLED") return info;
    await page.waitForTimeout(100);
  }
  return extensionInfo(page);
}

function watch(page, label) {
  page.on("pageerror", (err) => problem(`uncaught error on ${label}: ${err.message}`));
}

async function run() {
  if (options.zip) {
    const found = stageZip(options.zip, extensionDir, manifest);
    for (const message of found) problem(message);
    if (found.length) return;
    ok(`the zip holds exactly the files this commit ships (sha256 ${sha256(readFileSync(options.zip))})`);
  } else stage(extensionDir, manifest);

  context = await chromium.launchPersistentContext(profileDir, {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  context.setDefaultTimeout(TIMEOUT);

  const offOrigin = [];
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith(`${ORIGIN}/`)) {
      return request.resourceType() === "document"
        ? route.fulfill({ status: 200, contentType: "text/html", body: STUB })
        : route.fulfill({ status: 204, body: "" });
    }
    if (/^(chrome|chrome-extension|devtools|about|data|blob):/.test(url)) return route.continue();
    offOrigin.push(url);
    return route.abort();
  });

  const admin = context.pages()[0] || (await context.newPage());
  const notLoaded = (loaded) =>
    new Error(
      `Chrome did not load the extension (loaded: ${loaded.join(", ") || "nothing"}). ` +
        "That is what a manifest Chrome rejects looks like."
    );
  let info = await extensionInfo(admin);
  let id;
  if (!info) {
    id = idFromPath(extensionDir);
    console.log("  note chrome://extensions is not readable in this Chromium; skipping Chrome's own error list");
  } else if (info.missing) {
    throw notLoaded(info.loaded);
  } else {
    id = info.id;
    info = await collectErrors(admin, id);
    if (!info || info.missing) throw notLoaded(info ? info.loaded : []);
    if (info.version !== manifest.version) problem(`Chrome loaded version ${info.version}, manifest says ${manifest.version}`);
    if (info.state !== "ENABLED") problem(`extension state is ${info.state}, expected ENABLED`);
    if (!info.collecting) problem("could not turn on Chrome's error collection, so its error list would prove nothing");
    for (const w of info.installWarnings) problem(`Chrome's manifest warning: ${w}`);
    for (const e of info.manifestErrors) problem(`Chrome's manifest warning: ${e}`);
    if (!problems.length) ok(`Chrome loaded ${manifest.name} ${info.version} with no manifest warnings`);
  }

  const tab = await context.newPage();
  watch(tab, "a YouTube tab");
  const isOn = () => document.documentElement.classList.contains("yt-rework");
  await tab.goto(`${ORIGIN}/`);
  await tab
    .waitForFunction(isOn)
    .then(() => ok(`content script ran: <html> has .${MASTER_CLASS}`))
    .catch(() => problem(`content script did not set .${MASTER_CLASS} on <html> within ${TIMEOUT / 1000}s`));

  const popup = await context.newPage();
  watch(popup, "the popup");
  await popup.goto(`chrome-extension://${id}/${manifest.action.default_popup}`);
  const master = popup.locator(MASTER_TOGGLE);
  const flip = () => popup.locator(`label:has(${MASTER_TOGGLE})`).click();
  try {
    await popup.waitForFunction((sel) => document.querySelector(sel)?.checked === true, MASTER_TOGGLE);
    ok("popup opened and shows the master switch on");

    await flip();
    await tab.waitForFunction(() => !document.documentElement.classList.contains("yt-rework"));
    if (await master.isChecked()) problem("master switch still reads on after switching it off");
    const leftovers = await tab.evaluate(() =>
      [...document.documentElement.attributes].map((a) => a.name).filter((n) => n.startsWith("data-ytr-"))
    );
    if (leftovers.length) problem(`master off left attributes on <html>: ${leftovers.join(", ")}`);
    else ok("master off: the open tab dropped the class and every data-ytr-* attribute");

    await flip();
    await tab.waitForFunction(isOn);
    ok("master on again: the open tab picked it back up");
  } catch (e) {
    problem(`popup master switch round trip: ${e.message.split("\n")[0]}`);
  }
  try {
    await popup.reload();
    await popup.waitForFunction((sel) => document.querySelector(sel)?.checked === true, MASTER_TOGGLE);
    const cdp = await context.newCDPSession(popup);
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    const controlRoles = ["checkbox", "combobox", "button"];
    const controls = nodes.filter((n) => !n.ignored && controlRoles.includes(n.role?.value));
    const unnamed = controls.filter((n) => !(n.name?.value || "").trim());
    for (const role of controlRoles) {
      const count = unnamed.filter((n) => n.role.value === role).length;
      if (count) problem(`popup: ${count} ${role}(s) have no accessible name`);
    }
    if (!unnamed.length) ok(`popup: all ${controls.length} checkboxes, menus and buttons have an accessible name`);

    await popup.keyboard.press("Tab");
    const ring = await popup.evaluate(() => {
      const track = document.activeElement?.nextElementSibling;
      const style = track && document.defaultView.getComputedStyle(track);
      return {
        onFirstSwitch: document.activeElement?.matches("input[type=checkbox]") ?? false,
        outlineStyle: style?.outlineStyle,
        outlineWidth: parseFloat(style?.outlineWidth),
      };
    });
    if (!ring.onFirstSwitch) problem("popup: Tab did not land on the first switch");
    else if (ring.outlineStyle === "none" || !(ring.outlineWidth > 0))
      problem(`popup: keyboard focus on the first switch draws no ring (outline ${ring.outlineStyle} ${ring.outlineWidth}px)`);
    else ok("popup: keyboard focus on a switch draws a visible ring on its track");
  } catch (e) {
    problem(`popup accessibility check: ${e.message.split("\n")[0]}`);
  }
  try {
    const devanagari = "@%e0%a4%a8%e0%a4%ae%e0%a4%b8%e0%a5%8d%e0%a4%a4%e0%a5%87";
    const seeded = { "@first": 3, [devanagari]: 2, "@last": 1 };
    const unblockButton = (key) => popup.locator(`button[data-unblock="${key}"]`);
    const activeKey = () => popup.evaluate(() => document.activeElement?.dataset?.unblock ?? null);
    await popup.evaluate((blocked) => chrome.storage.sync.set({ blocked }), seeded);
    await popup.reload();
    await unblockButton(devanagari).waitFor();
    const shown = await popup.locator(".blocked-key").nth(1).textContent();
    const named = await unblockButton(devanagari).getAttribute("aria-label");
    if (shown === "@नमस्ते" && named === "Unblock @नमस्ते") ok("popup: a non-Latin blocked handle is listed decoded, in the row and the button name");
    else problem(`popup: non-Latin blocked handle shown as "${shown}" / "${named}", expected the decoded @नमस्ते`);

    await unblockButton(devanagari).focus();
    await popup.evaluate(() => {
      globalThis.focusedBeforeWrite = document.activeElement;
    });
    await popup.evaluate(() => chrome.storage.sync.set({ stars: { "@someone": 1 } }));
    await popup.waitForTimeout(300);
    const kept = await popup.evaluate(() => document.activeElement === globalThis.focusedBeforeWrite);
    if (kept) ok("popup: a synced write that leaves the blocklist alone keeps focus on the same unblock button");
    else problem("popup: a synced write that leaves the blocklist alone moved focus off the unblock button");

    await popup.keyboard.press("Enter");
    await popup.waitForFunction(() => !document.querySelector("button[data-unblock^='@%e0']"));
    const stored = await popup.evaluate(() => chrome.storage.sync.get("blocked").then((r) => Object.keys(r.blocked)));
    const landed = await activeKey();
    if (stored.length === 2 && !stored.includes(devanagari) && landed === "@last")
      ok("popup: Enter on a middle unblock button removes that channel and focus moves to the next row's button");
    else problem(`popup: after Enter on the middle row, storage holds [${stored}] and focus is on ${landed}, expected the next row's button`);
    const bare = "UCsmokebare00000000000000";
    await popup.evaluate(
      (key) =>
        Promise.all([
          chrome.storage.local.set({ blockedNames: { [key]: "Smoke Bare" } }),
          chrome.storage.sync.set({ blocked: { [key]: 1 } }),
        ]),
      bare
    );
    const bareNamed = await popup
      .waitForFunction(() => [...document.querySelectorAll(".blocked-key")].map((el) => el.textContent).join() === "Smoke Bare", null, { timeout: 5000 })
      .then(() => true, () => false);
    if (bareNamed) ok("popup: a channel blocked by its id alone is listed by its name");
    else problem("popup: a channel blocked by its id alone is not listed by its name");
    await popup.evaluate(() => Promise.all([chrome.storage.sync.remove(["blocked", "stars"]), chrome.storage.local.remove("blockedNames")]));
  } catch (e) {
    problem(`popup blocked list check: ${e.message.split("\n")[0]}`);
  }
  await popup.close();

  for (const route of ROUTES) {
    const before = problems.length;
    await tab.goto(ORIGIN + route);
    await tab.waitForFunction(isOn).catch(() => problem(`${route}: .${MASTER_CLASS} never appeared`));
    await tab.waitForTimeout(400);
    if (problems.length === before) ok(`${route} -> ${new URL(tab.url()).pathname}`);
  }

  const store = await context.newPage();
  watch(store, "the popup");
  const serve = (body) => (route) => route.fulfill({ status: 200, contentType: "text/html", body });
  try {
    await store.goto(`chrome-extension://${id}/${manifest.action.default_popup}`);
    await store.evaluate(() => chrome.storage.sync.set({ topics: [{ id: "t_smoke", name: "Smoke topic", playlists: [] }] }));
    await tab.route(`${ORIGIN}/feed/subscriptions`, serve(SUBS_STUB));
    await tab.route(`${ORIGIN}/`, serve(HOME_STUB));
    await tab.goto(`${ORIGIN}/feed/subscriptions`);
    await tab.evaluate(() => globalThis.dispatchEvent(new Event("yt-navigate-finish")));
    await tab.hover("yt-lockup-view-model");
    await tab.click(".ytr-ovf-btn");
    await tab.click('.ytr-ovf-menu [role="menuitemcheckbox"]');
    await tab.waitForFunction(() => document.getElementById("ytr-saved-toast")?.textContent === "Saved to Smoke topic");
    const readSaved = () =>
      store.evaluate(async () => ({
        topics: (await chrome.storage.sync.get("topics")).topics,
        saved: (await chrome.storage.local.get("saved")).saved || {},
      }));
    let stored = await readSaved();
    for (let i = 0; i < 20 && !stored.saved[SAVED_VIDEO]; i++) {
      await store.waitForTimeout(100);
      stored = await readSaved();
    }
    const ids = (stored.topics[0].videos || []).map((v) => v.id);
    const record = stored.saved[SAVED_VIDEO];
    if (ids.join() === SAVED_VIDEO && record && record.title === SAVED_TITLE && record.by === "Smoke Channel")
      ok("inbox: Save to topic stores the id in the synced topic and the title and creator locally, and says so");
    else problem(`inbox: after Save to topic, the topic holds [${ids}] and the local record is ${JSON.stringify(record)}`);
    await tab.goto(`${ORIGIN}/`);
    await tab.waitForFunction(() => document.querySelector(".ytr-card-count")?.textContent === "1 saved video");
    await tab.click(".ytr-card-name");
    const listed = await tab.locator(".ytr-saved-title").textContent();
    if (listed === SAVED_TITLE) ok("Library: the topic counts the saved video and its course lists it by title");
    else problem(`Library: the course lists the saved video as "${listed}", expected "${SAVED_TITLE}"`);
  } catch (e) {
    problem(`saved video round trip: ${e.message.split("\n")[0]}`);
  } finally {
    await tab.unroute(`${ORIGIN}/feed/subscriptions`);
    await tab.unroute(`${ORIGIN}/`);
    await tab.goto("about:blank").catch(() => {});
    await store.evaluate(() => Promise.all([chrome.storage.sync.remove("topics"), chrome.storage.local.remove("saved")])).catch(() => {});
    await store.close();
  }

  const course = await context.newPage();
  watch(course, "the popup");
  try {
    await course.goto(`chrome-extension://${id}/${manifest.action.default_popup}`);
    await course.evaluate(
      ([list, videos]) =>
        Promise.all([
          chrome.storage.local.set({ progress: { [list]: { updatedAt: 1, title: "Smoke course", videos } } }),
          chrome.storage.sync.set({ topics: [{ id: "t_course", name: "Course", playlists: [{ id: list }] }] }),
        ]),
      [COURSE_LIST, COURSE_ORDER.map((n) => ({ id: lectureId(n), title: `${n}. Lecture`, ratio: 0, watched: false }))]
    );
    await tab.route(`${ORIGIN}/`, serve(COURSE_STUB));
    await tab.route(`${ORIGIN}/watch?*`, serve(LECTURE_STUB));
    await tab.goto(`${ORIGIN}/`);
    const doodle = await tab.locator("ytd-yoodle-renderer").isVisible();
    if (doodle) problem("top bar: a YouTube doodle shows behind the LearnTube wordmark");
    else ok("top bar: a YouTube doodle stays hidden behind the LearnTube wordmark");
    await tab.click(".ytr-card-name");
    const orderIs = (want) =>
      tab
        .waitForFunction(
          (expected) => [...document.querySelectorAll(".ytr-lec-title")].map((el) => parseInt(el.textContent, 10)).join() === expected,
          want.join(),
          { timeout: 5000 }
        )
        .then(() => true, () => false);
    const organize = async (text) => {
      await tab.click(".ytr-module-organize");
      await tab.locator(".ytr-module-menu button", { hasText: text }).click();
    };
    const started = await orderIs(COURSE_ORDER);
    await organize("By number in title");
    const sorted = await orderIs([1, 2, 3, 4]);
    const drag = async (n, rows) => {
      const row = await tab.locator(`[data-lecture-id="${lectureId(n)}"]`).boundingBox();
      const grip = await tab.locator(`[data-lecture-id="${lectureId(n)}"] .ytr-grip`).boundingBox();
      const x = grip.x + grip.width / 2;
      const y = grip.y + grip.height / 2;
      await tab.mouse.move(x, y);
      await tab.mouse.down();
      await tab.mouse.move(x, y + rows * row.height, { steps: 5 });
      await tab.mouse.up();
    };
    await tab.evaluate(() => {
      globalThis.courseBeforeDrag = document.querySelector(".ytr-course");
    });
    await drag(1, 2);
    const dragged = await orderIs([2, 3, 1, 4]);
    await drag(1, -2);
    const draggedBack = await orderIs([1, 2, 3, 4]);
    await tab.waitForTimeout(600);
    const steady = await tab.evaluate(() => globalThis.courseBeforeDrag === document.querySelector(".ytr-course") && !document.querySelector(".is-lifted"));
    if (dragged && draggedBack && steady && (await orderIs([1, 2, 3, 4])))
      ok("course: a lecture dragged by its handle lands where it is dropped, and saving it does not redraw the course");
    else problem(`course: drag checks were down ${dragged}, back up ${draggedBack}, course not redrawn ${steady}`);
    await tab.focus(`[data-lecture-id="${lectureId(4)}"] .ytr-lec-mark`);
    await tab.keyboard.press("Shift+Tab");
    await tab.keyboard.press("Alt+ArrowUp");
    const moved = await orderIs([1, 2, 4, 3]);
    const readOrder = () =>
      course.evaluate(async (list) => {
        const { progress } = await chrome.storage.local.get("progress");
        const { topics } = await chrome.storage.sync.get("topics");
        return topics[0].playlists[0].sort === "own" && (progress[list].own || []).join();
      }, COURSE_LIST);
    for (let i = 0; i < 50 && (await readOrder()) !== [1, 2, 4, 3].map(lectureId).join(); i++) await course.waitForTimeout(100);
    await tab.reload();
    await tab.click(".ytr-card-name");
    const kept = await orderIs([1, 2, 4, 3]);
    if (started && sorted && moved && kept) ok("course: lectures sort by number, move with Alt+Up, and keep that order after a reload");
    else problem(`course: order checks were start ${started}, by number ${sorted}, moved ${moved}, after reload ${kept}`);
    await organize("Remove from topic");
    await tab.waitForFunction(() => !document.querySelector(".ytr-module"));
    await tab.locator("#ytr-saved-toast button").click();
    if (await orderIs([1, 2, 4, 3])) ok("course: a removed playlist comes back in its order with Undo");
    else problem("course: Undo did not bring the removed playlist back in its order");

    const opened = await tab.evaluate(
      ([vid, list]) =>
        new Promise((resolve) => {
          const app = document.querySelector("ytd-app") || document.body.appendChild(document.createElement("ytd-app"));
          const stage = () => document.getElementById("yt-rework-stage");
          const seen = {};
          const row = document.querySelector(`[data-lecture-id="${vid}"]`);
          app.addEventListener(
            "yt-navigate",
            () => {
              const box = document.querySelector("#yt-rework-stage .ytr-stage-box");
              const width = Math.min(globalThis.innerWidth - 32, 1280);
              const height = Math.max(360, Math.min((width * 9) / 16, globalThis.innerHeight - 116));
              const drawn = box && box.getBoundingClientRect();
              seen.first = !!drawn && Math.abs(drawn.height - height) < 1 && drawn.top === 68;
              seen.title = stage()?.textContent === row.querySelector(".ytr-lec-title").textContent;
              app.dispatchEvent(new CustomEvent("yt-navigate-start", { bubbles: true }));
              const page = document.createElement("ytd-watch-flexy");
              page.setAttribute("video-id", vid);
              page.innerHTML = "<ytd-watch-metadata><h1>Lecture</h1></ytd-watch-metadata>";
              globalThis.history.pushState(null, "", `/watch?v=${vid}&list=${list}`);
              app.append(page);
              setTimeout(() => {
                seen.over = !stage() || stage().classList.contains("is-over");
                document.dispatchEvent(new Event("wheel", { bubbles: true }));
                seen.gone = !stage();
                page.remove();
                resolve(seen);
              }, 200);
            },
            { once: true }
          );
          row.click();
          seen.atOnce = !!stage();
          setTimeout(() => resolve(seen), 3000);
        }),
      [lectureId(2), COURSE_LIST]
    );
    if (opened.atOnce && opened.first && opened.title && opened.over && opened.gone)
      ok("course: a clicked lecture's place and title are drawn before YouTube is asked to open it, then make way for the page");
    else problem(`course: opening a lecture gave ${JSON.stringify(opened)}`);

    await tab.goto(`${ORIGIN}/watch?v=${lectureId(2)}&list=${COURSE_LIST}`);
    await tab.waitForSelector(".ytr-pill-next");
    const rail = await tab.evaluate(() => ({
      shown: [...document.querySelectorAll("[data-rail]")].filter((b) => b.offsetHeight).map((b) => b.dataset.rail).join(),
      room: globalThis.getComputedStyle(document.getElementById("columns")).paddingInlineEnd,
    }));
    if (rail.shown === "description" && rail.room === "64px") ok("lecture page: YouTube's side rail keeps only Description and has its own space");
    else problem(`lecture page: the side rail shows "${rail.shown}" with ${rail.room} of space, expected description and 64px`);
    const side = await tab.evaluate(() => {
      const panel = document.querySelector("#panels > *");
      const chat = document.querySelector("ytd-live-chat-frame");
      const seen = (el) => !!el.offsetHeight;
      const closed = seen(document.getElementById("secondary"));
      panel.setAttribute("visibility", "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED");
      const opened = seen(panel);
      panel.setAttribute("visibility", "ENGAGEMENT_PANEL_VISIBILITY_HIDDEN");
      chat.removeAttribute("collapsed");
      const chatting = seen(chat);
      chat.setAttribute("collapsed", "");
      return { closed, opened, chatting };
    });
    if (!side.closed && side.opened && side.chatting) ok("lecture page: the side column is hidden until a panel or live chat is opened, then it shows");
    else problem(`lecture page: side column shown while closed ${side.closed}, with a panel open ${side.opened}, with chat open ${side.chatting}`);
    const steered = await tab.evaluate(
      () =>
        new Promise((resolve) => {
          const app = document.querySelector("ytd-app");
          const seen = [];
          app.addEventListener("yt-navigate", (e) => seen.push(e.detail?.endpoint?.watchEndpoint?.videoId));
          document.querySelector("video").dispatchEvent(new Event("ended"));
          app.dispatchEvent(
            new CustomEvent("yt-navigate", { bubbles: true, detail: { endpoint: { watchEndpoint: { videoId: "youtubepick" } } } })
          );
          setTimeout(() => resolve(seen.join()), 200);
        })
    );
    if (steered === lectureId(4)) ok("course: when a lecture ends, autoplay follows the course order");
    else problem(`course: when a lecture ended, the page went to "${steered}", expected ${lectureId(4)}`);

    await tab.goto(`${ORIGIN}/watch?v=${lectureId(1)}&list=${COURSE_LIST}`);
    await tab.waitForSelector(".ytr-pill-next");
    const carriedOn = await tab.evaluate(
      () =>
        new Promise((resolve) => {
          document
            .querySelector("ytd-app")
            .addEventListener("yt-navigate", (e) => resolve(e.detail?.endpoint?.watchEndpoint?.videoId));
          document.getElementById("movie_player").classList.add("ended-mode");
          document.querySelector("video").dispatchEvent(new Event("ended"));
          setTimeout(() => resolve("nothing"), 3000);
        })
    );
    if (carriedOn === lectureId(2)) ok("course: the next lecture plays even when YouTube has nothing after the one that ended");
    else problem(`course: with no next video from YouTube, the page went to "${carriedOn}", expected ${lectureId(2)}`);
  } catch (e) {
    problem(`course check: ${e.message.split("\n")[0]}`);
  } finally {
    await tab.unroute(`${ORIGIN}/`);
    await tab.unroute(`${ORIGIN}/watch?*`);
    await tab.goto("about:blank").catch(() => {});
    await course.evaluate(() => Promise.all([chrome.storage.sync.remove("topics"), chrome.storage.local.remove("progress")])).catch(() => {});
    await course.close();
  }

  const keeper = await context.newPage();
  watch(keeper, "the popup");
  let hashtagRows = [];
  try {
    await keeper.goto(`chrome-extension://${id}/${manifest.action.default_popup}`);
    await tab.route(`${ORIGIN}/hashtag/smoke`, (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: hashtagStub(hashtagRows) })
    );
    const readBlocked = () => keeper.evaluate(async () => (await chrome.storage.sync.get("blocked")).blocked || {});
    const blockedWrites = () => keeper.evaluate(() => globalThis.blockedWrites);
    const setBlocked = async (blocked) => {
      await tab.goto("about:blank");
      let held = false;
      for (let i = 0; i < 10 && !held; i++) {
        await keeper.evaluate(async (b) => {
          const { settings } = await chrome.storage.sync.get("settings");
          const plain = Object.assign({}, settings);
          ["blockedCreators", "stars", "topics", "mirrorTag", "mirrorFrom"].forEach((k) => delete plain[k]);
          await chrome.storage.sync.remove(["blocked", "stars", "topics"]);
          await chrome.storage.sync.set(b ? { settings: plain, blocked: b } : { settings: plain });
        }, blocked);
        await keeper.waitForTimeout(200);
        held = await keeper.evaluate(async (b) => {
          const now = await chrome.storage.sync.get(["settings", "blocked", "stars", "topics"]);
          const settings = now.settings || {};
          const want = b || {};
          const have = now.blocked || {};
          return (
            ["blockedCreators", "stars", "topics", "mirrorTag", "mirrorFrom"].every((k) => !(k in settings)) &&
            now.stars === undefined &&
            now.topics === undefined &&
            (b ? now.blocked !== undefined : now.blocked === undefined) &&
            Object.keys(have).length === Object.keys(want).length &&
            Object.keys(want).every((k) => have[k] === want[k])
          );
        }, blocked);
      }
      if (!held) problem("block checks: another write kept replacing the blocked list the test had just set");
      await keeper.evaluate(() => {
        globalThis.blockedWrites = 0;
        if (globalThis.countingWrites) return;
        globalThis.countingWrites = true;
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area === "sync" && changes.blocked) globalThis.blockedWrites++;
        });
      });
    };
    const pollBlocked = async (done) => {
      let b = await readBlocked();
      for (let i = 0; i < 60 && !done(b); i++) {
        await keeper.waitForTimeout(100);
        b = await readBlocked();
      }
      return b;
    };
    const openHashtag = async (rows) => {
      hashtagRows = rows;
      await tab.goto(`${ORIGIN}/hashtag/smoke`);
      await tab.evaluate(() => globalThis.dispatchEvent(new Event("yt-navigate-finish")));
    };
    const rowStates = () =>
      tab.evaluate(() =>
        JSON.stringify(
          Object.fromEntries(
            [...document.querySelectorAll("ytd-rich-item-renderer")].map((r) => [r.dataset.row, document.defaultView.getComputedStyle(r).display === "none" ? "hidden" : "shown"])
          )
        )
      );
    const rowsAre = (want) =>
      tab
        .waitForFunction(
          (expected) =>
            Object.entries(expected).every(([vid, hidden]) => {
              const row = document.querySelector(`ytd-rich-item-renderer[data-row="${vid}"]`);
              return !!row && (document.defaultView.getComputedStyle(row).display === "none") === hidden;
            }),
          want,
          { timeout: 5000 }
        )
        .then(
          () => true,
          () => false
        );
    const exactly = (b, want) => JSON.stringify(b) === JSON.stringify(want);
    const sameEntries = (b, want) => Object.keys(b).length === Object.keys(want).length && Object.keys(want).every((k) => b[k] === want[k]);

    await setBlocked(null);
    await openHashtag([channelRow("smkboth0001", BOTH, "handle"), channelRow("smkboth0002", BOTH, "id"), channelRow("smkothr0001", OTHER, "handle")]);
    await tab.click('[data-row="smkboth0001"] button.menu');
    await tab.click(".ytr-native-block");
    let stored = await pollBlocked((b) => !!b[BOTH.handle]);
    if (Object.keys(stored).length === 1 && new RegExp(`^\\d{13} ${BOTH.id}$`).test(stored[BOTH.handle]))
      ok("block: blocking from a row that gives both names stores one entry carrying the @handle and the id");
    else problem(`block: after blocking from a both-names row, storage holds ${JSON.stringify(stored)}`);
    if (await rowsAre({ smkboth0001: true, smkboth0002: true, smkothr0001: false }))
      ok("block: a row that names the channel only by its id is hidden at once, other channels stay");
    else problem(`block: after blocking, the rows are ${await rowStates()}`);
    await openHashtag([channelRow("smkboth0002", BOTH, "id"), channelRow("smkothr0001", OTHER, "handle")]);
    if (await rowsAre({ smkboth0002: true, smkothr0001: false }))
      ok("block: on a fresh hashtag-style page the id-only row of that channel is hidden");
    else problem(`block: on a fresh hashtag-style page the rows are ${await rowStates()}`);

    await setBlocked({ [OLD.handle]: 1700000000000 });
    await openHashtag([channelRow("smkoldx0001", OLD, "none"), channelRow("smkoldx0002", OLD, "id"), channelRow("smkothr0001", OTHER, "handle")]);
    stored = await pollBlocked((b) => typeof b[OLD.handle] === "string");
    await keeper.waitForTimeout(1500);
    stored = await readBlocked();
    let writes = await blockedWrites();
    if (exactly(stored, { [OLD.handle]: `1700000000000 ${OLD.id}` }) && writes === 1)
      ok("block: an old one-name entry gains the id from a row that gives both names, in one write");
    else problem(`block: an old one-name entry became ${JSON.stringify(stored)} after ${writes} write(s)`);
    if (await rowsAre({ smkoldx0001: true, smkoldx0002: true, smkothr0001: false }))
      ok("block: after that, the id-only row of the old entry's channel is hidden");
    else problem(`block: after the old entry learned its id, the rows are ${await rowStates()}`);

    await setBlocked({ [LINK.handle]: 1700000000000 });
    await openHashtag([channelRow("smklink0001", LINK, "handle"), channelRow("smkothr0001", OTHER, "handle")]);
    stored = await pollBlocked((b) => typeof b[LINK.handle] === "string");
    await keeper.waitForTimeout(1500);
    stored = await readBlocked();
    writes = await blockedWrites();
    if (exactly(stored, { [LINK.handle]: `1700000000000 ${LINK.id}` }) && writes === 1)
      ok("block: an old @handle-only entry gains the id, in one write, from a row that links the @handle and whose data gives both names");
    else problem(`block: an old @handle-only entry with a row linking its @handle became ${JSON.stringify(stored)} after ${writes} write(s)`);
    await openHashtag([channelRow("smklink0001", LINK, "handle"), channelRow("smklink0002", LINK, "id"), channelRow("smkothr0001", OTHER, "handle")]);
    if (await rowsAre({ smklink0001: true, smklink0002: true, smkothr0001: false }))
      ok("block: after that, a row naming that channel only by its id is hidden");
    else problem(`block: after the @handle-only entry learned its id from a linked row, the rows are ${await rowStates()}`);

    await setBlocked({ [PAIR.handle]: 1700000000001, [PAIR.id]: 1700000000005 });
    await openHashtag([channelRow("smkpair0001", PAIR, "none"), channelRow("smkothr0001", OTHER, "handle")]);
    stored = await pollBlocked((b) => Object.keys(b).length === 1);
    await keeper.waitForTimeout(500);
    writes = await blockedWrites();
    if (exactly(await readBlocked(), { [PAIR.handle]: `1700000000005 ${PAIR.id}` }) && writes === 1)
      ok("block: two old entries for one channel become one, keeping the newer time, in one write");
    else problem(`block: two old entries for one channel became ${JSON.stringify(stored)} after ${writes} write(s)`);

    await setBlocked({ [BOTH.handle]: `1700000000010 ${BOTH.id}`, [BOTH.id]: 1700000000002, [NUM.handle]: 1700000000003 });
    await openHashtag([channelRow("smkboth0001", BOTH, "handle"), channelRow("smkboth0002", BOTH, "id"), channelRow("smknumx0001", NUM, "handle", true)]);
    const shownBefore = await rowsAre({ smkboth0001: true, smkboth0002: true, smknumx0001: true });
    const list = await context.newPage();
    watch(list, "the popup");
    await list.goto(`chrome-extension://${id}/${manifest.action.default_popup}`);
    await list.locator(`button[data-unblock="${BOTH.handle}"]`).waitFor();
    const listed = await list.locator(".blocked-key").allTextContents();
    if (shownBefore && listed.join() === `${BOTH.handle},${NUM.handle}`)
      ok("popup: a channel held under both names is listed once, by its @handle, newest first");
    else problem(`popup: the blocked list reads [${listed}] (rows ${await rowStates()})`);
    await list.click(`button[data-unblock="${BOTH.handle}"]`);
    stored = await pollBlocked((b) => !b[BOTH.handle]);
    if (exactly(stored, { [NUM.handle]: 1700000000003 }) && (await rowsAre({ smkboth0001: false, smkboth0002: false, smknumx0001: true })))
      ok("popup: Unblock removes every entry for the channel and its rows come back");
    else problem(`popup: after Unblock storage holds ${JSON.stringify(stored)} and the rows are ${await rowStates()}`);
    await list.close();

    await setBlocked({ [NUM.handle]: 1700000000003 });
    await openHashtag([channelRow("smknumh0001", NUM, "handle", true), channelRow("smknumx0002", NUM, "id"), channelRow("smkothr0001", OTHER, "handle")]);
    const sameAsBefore = await rowsAre({ smknumh0001: true, smknumx0002: false, smkothr0001: false });
    const more = [];
    for (let n = 2; n <= 7; n++) {
      more.push(`smknumh000${n}`);
      await tab.evaluate((html) => document.querySelector("#contents").insertAdjacentHTML("beforeend", html), channelRow(`smknumh000${n}`, NUM, "handle", true));
      await tab.waitForTimeout(n < 5 ? 700 : 1500);
    }
    const stillHidden = await rowsAre(Object.fromEntries(more.map((vid) => [vid, true])));
    stored = await readBlocked();
    writes = await blockedWrites();
    if (sameAsBefore && stillHidden && exactly(stored, { [NUM.handle]: 1700000000003 }) && writes === 0)
      ok("block: an old list of plain times blocks by its names as before and is not rewritten when no row gives the second name");
    else problem(`block: with an old-shape list the rows are ${await rowStates()}, storage ${JSON.stringify(stored)}, ${writes} write(s)`);
    const asked = (await tab.evaluate(() => document.defaultView.asked)).filter((vid) => vid.startsWith("smknumh"));
    if (asked.length === 3 && new Set(asked).size === 3)
      ok("block: a one-name block whose rows never give the second name is asked about 3 different rows in the tab, then no more");
    else problem(`block: rows of a one-name block that never gives its second name were asked ${asked.length} time(s): ${asked.join(", ")}`);

    const newCost = NEWCAP.handle.length + 44;
    let capList = pairedFill("capfill", 1, 1700000000011);
    for (let n = 2; itemBytes(pairedFill("capfill", n, 1700000000011)) <= 8192; n++) capList = pairedFill("capfill", n, 1700000000011);
    const padLength = () => 8192 - itemBytes(capList) - 44 - (newCost - 10);
    while (padLength() < 2) delete capList[Object.keys(capList).pop()];
    capList["@p" + "x".repeat(padLength() - 2)] = `1790000000001 UCcappad${"0".repeat(16)}`;
    const oldest = Object.keys(capList)[0];
    await setBlocked(capList);
    await openHashtag([channelRow("smkncap0001", NEWCAP, "handle"), channelRow("smkothr0001", OTHER, "handle")]);
    await tab.click('[data-row="smkncap0001"] button.menu');
    await tab.click(".ytr-native-block");
    stored = await pollBlocked((b) => !!b[NEWCAP.handle]);
    await keeper.waitForTimeout(500);
    stored = await readBlocked();
    const changed = Object.keys(capList).filter((k) => stored[k] !== capList[k]);
    if (
      new RegExp(`^\\d{13} ${NEWCAP.id}$`).test(stored[NEWCAP.handle] || "") &&
      changed.length === 1 && changed[0] === oldest && stored[oldest] === parseInt(capList[oldest], 10) &&
      Object.keys(stored).length === Object.keys(capList).length + 1 && itemBytes(stored) <= 8192
    )
      ok("block: on a list at the size limit a new block is saved, and only the oldest entry loses its second name to make room");
    else problem(`block: at the size limit the new block is ${JSON.stringify(stored[NEWCAP.handle])}, changed entries ${JSON.stringify(changed)}, ${itemBytes(stored)} bytes`);

    const roomList = Object.assign({ [ROOM.handle]: 1700000000003 }, pairedFill("roomfill", 1, 1700000000021));
    for (let n = 2; itemBytes(Object.assign({ [ROOM.handle]: 1700000000003 }, pairedFill("roomfill", n, 1700000000021))) <= 8192 - 300; n++)
      Object.assign(roomList, pairedFill("roomfill", n, 1700000000021));
    await setBlocked(roomList);
    await openHashtag([channelRow("smkroom0001", ROOM, "handle"), channelRow("smkothr0001", OTHER, "handle")]);
    const roomHidden = await rowsAre({ smkroom0001: true, smkothr0001: false });
    await keeper.waitForTimeout(2500);
    writes = await blockedWrites();
    const roomAsked = (await tab.evaluate(() => document.defaultView.asked)).filter((vid) => vid === "smkroom0001");
    if (roomHidden && roomAsked.length === 0 && writes === 0 && sameEntries(await readBlocked(), roomList))
      ok("block: with less than 512 bytes of room left, a row of a one-name block is not asked about and nothing is written");
    else problem(`block: near the size limit the row was asked ${roomAsked.length} time(s), ${writes} write(s), hidden ${roomHidden}`);

    await setBlocked({ [MOVED.id]: `1700000000005 @smokeoldname` });
    await openHashtag([channelRow("smkmove0001", MOVED, "handle"), channelRow("smkothr0001", OTHER, "handle")]);
    const movedShown = await rowsAre({ smkmove0001: false });
    await tab.click('[data-row="smkmove0001"] button.menu');
    await tab.click(".ytr-native-block");
    stored = await pollBlocked((b) => b[MOVED.id] !== "1700000000005 @smokeoldname");
    await openHashtag([channelRow("smkmove0001", MOVED, "handle"), channelRow("smkothr0001", OTHER, "handle")]);
    if (movedShown && exactly(stored, { [MOVED.id]: `1700000000005 ${MOVED.handle}` }) && (await rowsAre({ smkmove0001: true, smkothr0001: false })))
      ok("block: blocking a channel whose @handle changed replaces the old @handle in its entry, and the block holds after a reload");
    else problem(`block: after blocking a channel with a new @handle storage holds ${JSON.stringify(stored)}, rows ${await rowStates()}`);

    const fooList = { [FOO.id]: `1700000000001 ${FOO.handle}`, [BAR.id]: 1700000000007 };
    await setBlocked(fooList);
    await openHashtag([channelRow("smktakn0001", { handle: FOO.handle, id: BAR.id }, "none"), channelRow("smkothr0001", OTHER, "handle")]);
    const takenHidden = await rowsAre({ smktakn0001: true, smkothr0001: false });
    await keeper.waitForTimeout(2500);
    writes = await blockedWrites();
    const takenAsked = (await tab.evaluate(() => document.defaultView.asked)).includes("smktakn0001");
    if (takenHidden && takenAsked && writes === 0 && sameEntries(await readBlocked(), fooList))
      ok("block: a @handle already attached to another channel's entry is not attached a second time");
    else problem(`block: a taken @handle (row asked ${takenAsked}) left storage ${JSON.stringify(await readBlocked())} after ${writes} write(s)`);

    await setBlocked({ [POP.handle]: `1700000000005 ${POP.id}` });
    const pop = await context.newPage();
    watch(pop, "the popup");
    await pop.goto(`chrome-extension://${id}/${manifest.action.default_popup}`);
    await pop.locator(`button[data-unblock="${POP.handle}"]`).waitFor();
    await pop.evaluate((stale) => {
      const button = document.createElement("button");
      button.dataset.unblock = stale;
      document.getElementById("blocked-list").appendChild(button);
      button.click();
    }, POP.id);
    stored = await pollBlocked((b) => !b[POP.handle]);
    if (exactly(stored, {}))
      ok("popup: Unblock on a row whose key became the other name of a joined entry removes that entry");
    else problem(`popup: Unblock by a joined entry's other name left ${JSON.stringify(stored)}`);
    await pop.close();
  } catch (e) {
    problem(`two-name block check: ${e.message.split("\n")[0]}`);
  } finally {
    await tab.unroute(`${ORIGIN}/hashtag/smoke`).catch(() => {});
    await keeper.evaluate(() => chrome.storage.sync.remove("blocked")).catch(() => {});
    await keeper.close();
  }

  if (offOrigin.length) {
    for (const url of new Set(offOrigin)) problem(`request to another host: ${url}`);
  } else ok("no request left www.youtube.com");

  if (info) {
    const after = await extensionInfo(admin);
    if (!after || after.missing) problem("the extension is no longer loaded at the end of the run");
    else {
      for (const e of new Set(after.runtimeErrors)) problem(`Chrome recorded an extension error: ${e}`);
      if (!after.runtimeErrors.length) ok("Chrome's error list for the extension is empty");
    }
  }
}

const deadline = setTimeout(() => {
  console.error("smoke test timed out after 120s");
  process.exit(1);
}, 120_000);

try {
  console.log(`Smoke test: ${manifest.name} ${manifest.version}, from ${options.zip || "the working files"}`);
  await run();
} catch (e) {
  problem(e.message);
} finally {
  clearTimeout(deadline);
  if (context) await context.close().catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
}

if (problems.length) {
  console.error(`\n${problems.length} problem${problems.length === 1 ? "" : "s"}.`);
  process.exit(1);
}
console.log("\nSmoke test passed.");
