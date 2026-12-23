const SETTINGS_KEY = "settings";
const TOPICS_KEY = "topics";
const STARS_KEY = "stars";
const BLOCKED_KEY = "blocked";
const SYNC_KEYS = [SETTINGS_KEY, TOPICS_KEY, STARS_KEY, BLOCKED_KEY];
const DEFAULT_SETTINGS = { masterEnabled: true };
const LEGACY_KEY = "listModeEnabled";

let reworkEnabled = false;

function apply(enabled) {
  reworkEnabled = !!enabled;
  syncRouteStamp();
  applyToggles();
  document.documentElement.classList.toggle("yt-rework", reworkEnabled);
}

const DEFAULT_TOGGLES = {
  hideShorts: true,
  hideWatchSuggestions: true,
  hideComments: true,
  hideEndCards: true,
  simplifyMasthead: true,
  replaceHome: true,
  showFeed: true,
  startOnSubscriptions: false,
  speedButtons: true,
};

let togglesCache = Object.assign({}, DEFAULT_TOGGLES);

let peekOn = false;
let peekView = "grid";
let blockedCache = {};

function readToggles(settings) {
  const t = settings && settings.toggles;
  return Object.assign({}, DEFAULT_TOGGLES, t && typeof t === "object" ? t : {});
}

function applyToggles() {
  const t = togglesCache;
  const h = document.documentElement;
  const on = reworkEnabled;
  h.toggleAttribute("data-ytr-show-shorts", on && t.hideShorts === false);
  h.toggleAttribute("data-ytr-show-suggestions", on && t.hideWatchSuggestions === false);
  h.toggleAttribute("data-ytr-show-comments", on && t.hideComments === false);
  h.toggleAttribute("data-ytr-show-endcards", on && t.hideEndCards === false);
  h.toggleAttribute("data-ytr-show-masthead", on && t.simplifyMasthead === false);
  h.toggleAttribute("data-ytr-show-home", on && t.replaceHome === false);
}

let ctxDead = false;

function ctxAlive() {
  if (ctxDead) return false;
  try {
    if (chrome.runtime.id) return true;
  } catch (_) {
  }
  ctxDead = true;
  return false;
}

function orphaned() {
  if (ctxAlive()) return false;
  showUpdatedNotice();
  return true;
}

function makeBoundedRetry(job, interval, duration, settleTicks) {
  let generation = 0;
  let scheduled = false;
  const start = () => {
    scheduled = false;
    const mine = ++generation;
    const deadline = Date.now() + duration;
    let idle = 0;
    const tick = () => {
      if (mine !== generation) return;
      const r = job();
      if (r === true) return;
      if (settleTicks) {
        idle = r === "idle" ? idle + 1 : 0;
        if (idle >= settleTicks) return;
      }
      if (Date.now() > deadline) return;
      setTimeout(tick, interval);
    };
    tick();
  };
  return function trigger() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(start);
  };
}

function isShortsPath(pathname) {
  return pathname === "/shorts" || pathname.startsWith("/shorts/");
}

const SHORTS_PENDING_MS = 5000;
let shortsPendingAt = 0;

function redirectShorts() {
  if (!isShortsPath(location.pathname)) {
    shortsPendingAt = 0;
    return;
  }
  if (!reworkEnabled) return;
  if (togglesCache.hideShorts === false) return;
  const m = /^\/shorts\/([\w-]{11})\/?$/.exec(location.pathname);
  let to = "/";
  if (m) {
    const q = new URLSearchParams(location.search);
    const t = q.get("t") || q.get("start");
    to = "/watch?v=" + m[1] + (t ? "&t=" + encodeURIComponent(t) : "");
  }
  if (Date.now() - shortsPendingAt < SHORTS_PENDING_MS) return;
  shortsPendingAt = Date.now();
  location.replace(location.origin + to);
}

window.addEventListener("popstate", redirectShorts);
window.addEventListener("yt-navigate-finish", redirectShorts);

function onSearchRoute() {
  return location.pathname === "/results";
}

function syncRouteStamp() {
  const el = document.documentElement;
  if (reworkEnabled && onSearchRoute())
    el.setAttribute("data-ytr-route", "search");
  else el.removeAttribute("data-ytr-route");
}
window.addEventListener("popstate", syncRouteStamp);
window.addEventListener("yt-navigate-finish", syncRouteStamp);

const LEARNTUBE_UI =
  '[id^="ytr-"], [id^="yt-rework-"], [class^="ytr-"], [class*=" ytr-"]';

function isHeldEnter(e) {
  return e.key === "Enter" && e.repeat && !e.isComposing && e.keyCode !== 229;
}

function inLearnTubeUi(node) {
  return !!node && typeof node.closest === "function" && !!node.closest(LEARNTUBE_UI);
}

window.addEventListener(
  "keydown",
  (e) => {
    if (!isHeldEnter(e) || !inLearnTubeUi(e.target)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  },
  true
);

const LEARNING_ROOT_ID = "yt-rework-learning";

let topicsCache = [];
let topicsSeeded = false;

let dragState = null;
let justDragged = false;

let addTileOpen = false;
let creatingTopic = false;

let currentTopicId = null;

const OPEN_COURSE_HINT = "ytr-open-course";
const OPEN_COURSE_HINT_TTL_MS = 60000;

function armOpenCourseHint(topicId) {
  openCourseHintDue = !!topicId;
  try {
    if (topicId)
      sessionStorage.setItem(
        OPEN_COURSE_HINT,
        JSON.stringify({ id: topicId, at: Date.now() })
      );
  } catch (_) {
  }
}

let openCourseHintDue = document.referrer.startsWith(location.origin + "/");

function readOpenCourseHint() {
  if (!openCourseHintDue) return null;
  try {
    const raw = sessionStorage.getItem(OPEN_COURSE_HINT);
    if (!raw) return null;
    let hint = null;
    try {
      hint = JSON.parse(raw);
    } catch (_) {}
    if (
      hint &&
      typeof hint.id === "string" &&
      Date.now() - hint.at < OPEN_COURSE_HINT_TTL_MS
    )
      return hint.id;
    sessionStorage.removeItem(OPEN_COURSE_HINT);
    return null;
  } catch (_) {
    return null;
  }
}

function takeOpenCourseHint() {
  const id = readOpenCourseHint();
  openCourseHintDue = false;
  try {
    if (id) sessionStorage.removeItem(OPEN_COURSE_HINT);
  } catch (_) {}
  return id;
}

const SPA_NAV_EVENT = "yt-rework:navigate";
const SPA_NAV_GRACE_MS = 700;

function isSameTabActivation(e, link) {
  return (
    e.button === 0 &&
    !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) &&
    (!link.target || link.target === "_self")
  );
}

const SPA_REPEAT_MS = 1000;
const SPA_HOP_STALE_MS = 10000;
let spaHop = null;
window.addEventListener("yt-navigate-start", () => {
  if (spaHop) spaHop.started = true;
});
window.addEventListener("yt-navigate-finish", () => {
  spaHop = null;
});

function followInApp(e, link) {
  if (e.defaultPrevented || !isSameTabActivation(e, link)) return;
  if (!ctxAlive()) return;
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin) return;
  const age = spaHop ? Date.now() - spaHop.at : Infinity;
  if (
    age < SPA_REPEAT_MS ||
    (age < SPA_HOP_STALE_MS && spaHop.href === url.href)
  ) {
    e.preventDefault();
    return false;
  }
  if (hopInApp(url)) e.preventDefault();
  return true;
}

function hopInApp(url) {
  const previous = spaHop;
  const hop = { href: url.href, at: Date.now(), started: false };
  spaHop = hop;
  const acked = !document.dispatchEvent(
    new CustomEvent(SPA_NAV_EVENT, {
      detail: url.pathname + url.search,
      cancelable: true,
    })
  );
  if (!acked) {
    spaHop = previous;
    return false;
  }
  if (stagePick) takeStagePick(true);
  setTimeout(() => {
    if (!hop.started) location.assign(url.href);
  }, SPA_NAV_GRACE_MS);
  return true;
}

const STAGE_ID = "yt-rework-stage";
const STAGE_PICK_MS = 1500;
const STAGE_WAIT_MS = 6000;
const STAGE_POSTER_MS = 1200;
const STAGE_TITLE_MS = 4000;
const STAGE_PAINT_MS = 60;
const STAGE_CARD =
  "ytd-rich-item-renderer, yt-lockup-view-model, ytd-video-renderer, ytd-playlist-video-renderer, ytd-grid-video-renderer, .ytr-lec, .ytr-continue";
let stagePick = null;
let stage = null;
let stageReplaying = false;

function noteStagePick(e) {
  if (stageReplaying) return;
  stagePick = null;
  if (!roomActive || location.pathname === "/watch") return;
  const link = e.target.closest && e.target.closest("a[href]");
  if (!link || !isSameTabActivation(e, link)) return;
  const inner = e.target.closest("button, [role='button'], ytd-thumbnail-overlay-toggle-button-renderer");
  if (inner && inner !== link && link.contains(inner)) return;
  const url = new URL(link.href, location.href);
  const id = url.origin === location.origin && url.pathname === "/watch" && url.searchParams.get("v");
  if (!id) return;
  stagePick = { id, link, at: Date.now() };
  if (e.isTrusted && !inLearnTubeUi(link) && link.closest(STAGE_CARD)) replayAfterStage(e, link);
}

function replayAfterStage(e, link) {
  const { target } = e;
  const { detail, screenX, screenY, clientX, clientY } = e;
  e.preventDefault();
  e.stopImmediatePropagation();
  takeStagePick(true);
  const mine = stage;
  let sent = false;
  const send = () => {
    if (sent || stage !== mine) return;
    sent = true;
    const again = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      detail,
      screenX,
      screenY,
      clientX,
      clientY,
    });
    stageReplaying = true;
    try {
      (link.contains(target) && link.isConnected ? target : link).dispatchEvent(again);
    } finally {
      stageReplaying = false;
    }
  };
  requestAnimationFrame(() => setTimeout(send, 0));
  setTimeout(send, STAGE_PAINT_MS);
}

function dropStage() {
  if (!stage) return;
  stage.sight.disconnect();
  stage.el.remove();
  stage = null;
}

function dropStageBox(s) {
  s.sight.disconnect();
  s.box.remove();
}

function stageCardFor(id) {
  for (const a of document.querySelectorAll(`a[href*="${CSS.escape(id)}"]`)) {
    const card = !a.closest("[hidden]") && a.closest(STAGE_CARD);
    if (card) return card;
  }
  return null;
}

function raiseStage({ id, link }, early) {
  const card = link.closest(STAGE_CARD) || stageCardFor(id) || link;
  const heading =
    card.querySelector("#video-title, .ytr-lec-title, .ytr-cont-title") || card.querySelector("h3");
  const thumb = [...card.querySelectorAll("img")].find(
    (i) => i.naturalWidth && /\/vi(?:_webp)?\//.test(i.currentSrc) && i.currentSrc.includes("/" + id + "/")
  );
  const el = makeEl("div", { attrs: { "aria-hidden": "true" } });
  el.id = STAGE_ID;
  if (/(?:^|; )wide=1/.test(document.cookie)) el.className = "is-wide";
  const box = makeEl("div", { className: "ytr-stage-box" });
  if (thumb) {
    const poster = makeEl("img", { className: "ytr-stage-poster", attrs: { alt: "", decoding: "sync" } });
    poster.src = thumb.currentSrc;
    box.append(poster);
  }
  const title = makeEl("div", { className: "ytr-stage-title", text: heading ? heading.textContent.trim() : "" });
  el.append(box, title);
  const mine = { el, box, title, id, early, at: Date.now(), over: 0, page: null, player: null };
  mine.sight = new IntersectionObserver((entries) => {
    const real = entries[entries.length - 1].boundingClientRect;
    const drawn = box.getBoundingClientRect();
    if (["top", "left", "width", "height"].some((side) => Math.abs(real[side] - drawn[side]) > 4)) dropStageBox(mine);
  });
  stage = mine;
  document.body.append(el);
  const watch = () => {
    if (stage !== mine) return;
    if (stageDone(mine)) dropStage();
    else requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
}

function stageDone(s) {
  const now = Date.now();
  if (!s.page) s.page = document.querySelector("ytd-watch-flexy");
  const here = currentWatchVideoId() === s.id && !!s.page && !s.page.hidden;
  if (!here) return !!s.over || now - s.at > (s.early ? STAGE_PICK_MS : STAGE_WAIT_MS);
  if (!s.over) {
    s.over = now;
    s.el.classList.add("is-over");
  }
  if (now - s.over > STAGE_TITLE_MS) return true;
  if (s.box.isConnected) {
    if (!s.player) {
      s.player = document.getElementById("movie_player");
      if (s.player) s.sight.observe(s.player);
    }
    const video = s.player && s.player.querySelector("video");
    if (
      now - s.over > STAGE_POSTER_MS ||
      (s.player && s.player.classList.contains("ad-showing")) ||
      (video && video.readyState > 1 && video.currentTime > 0)
    )
      dropStageBox(s);
  }
  if (s.title.isConnected) {
    const real = s.page.getAttribute("video-id") === s.id && s.page.querySelector("ytd-watch-metadata h1");
    if (!s.title.textContent || (real && real.textContent.trim())) s.title.remove();
  }
  return !s.el.firstChild;
}

function takeStagePick(early) {
  const pick = stagePick;
  stagePick = null;
  dropStage();
  if (pick && Date.now() - pick.at < STAGE_PICK_MS) raiseStage(pick, early);
}

function dropStageOnMove() {
  if (stage && stage.over) dropStage();
}

window.addEventListener("click", noteStagePick, true);
window.addEventListener("yt-navigate-start", () => {
  if (stage && stage.early) stage.early = false;
  else takeStagePick(false);
});
window.addEventListener("yt-navigate-finish", () => {
  if (stage && currentWatchVideoId() !== stage.id) dropStage();
});
window.addEventListener("popstate", dropStage);
window.addEventListener("yt-navigate-error", dropStage);
window.addEventListener("wheel", dropStageOnMove, { passive: true });
window.addEventListener("touchmove", dropStageOnMove, { passive: true });
window.addEventListener("keydown", dropStageOnMove, true);

const LEGACY_FIELD = {
  [TOPICS_KEY]: "topics",
  [STARS_KEY]: "stars",
  [BLOCKED_KEY]: "blockedCreators",
};
const MIRROR_TAG = "mirrorTag";
const MIRROR_BUDGET = 7000;

const syncRaw = {};
let syncSeeded = false;

function hasOwn(obj, key) {
  return !!obj && typeof obj === "object" && Object.prototype.hasOwnProperty.call(obj, key);
}

function blockTime(value) {
  if (typeof value === "number") return value;
  return typeof value === "string" ? parseInt(value, 10) || 0 : 0;
}

function blockOther(value) {
  if (typeof value !== "string") return null;
  const space = value.indexOf(" ");
  return space > 0 && space < value.length - 1 ? value.slice(space + 1) : null;
}

function syncSettingsOf(raw) {
  const s = raw[SETTINGS_KEY];
  return s && typeof s === "object" ? s : DEFAULT_SETTINGS;
}

function syncValue(raw, key) {
  const v =
    raw[key] !== undefined ? raw[key] : syncSettingsOf(raw)[LEGACY_FIELD[key]];
  if (key === TOPICS_KEY) return Array.isArray(v) ? v : [];
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

function isEmptyKind(v) {
  return Array.isArray(v) ? v.length === 0 : !v || Object.keys(v).length === 0;
}

function canonJSON(value) {
  return JSON.stringify(value, (k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.keys(v)
          .sort()
          .reduce((o, key) => {
            o[key] = v[key];
            return o;
          }, {})
      : v
  );
}

function sameJSON(a, b) {
  return a === b || JSON.stringify(a) === JSON.stringify(b) || canonJSON(a) === canonJSON(b);
}

function syncBytes(key, value) {
  return key.length + jsonBytes(value);
}

function fitsIn(key, value, limit) {
  const text = JSON.stringify(value) || "";
  return key.length + text.length * 6 <= limit || syncBytes(key, value) <= limit;
}

function jsonBytes(v) {
  const text = JSON.stringify(v);
  if (!text) return 0;
  let n = new TextEncoder().encode(text).length;
  for (const odd of text.match(/[<\u2028\u2029]|\\(?:ud[89a-f]..|.)/g) || []) {
    if (odd === "<") n += 5;
    else if (odd.length === 1) n += 3;
    else if (odd.length === 6) n -= 3;
  }
  const noStrings = text.replace(/"[^"\\]*(?:\\.[^"\\]*)*"/g, "");
  for (const num of noStrings.match(/-?\d[\d.e+-]{8,}|-?\d+[.e][\d.e+-]*/g) || []) {
    const x = Number(num);
    if (Number.isInteger(x) && x >= -2147483648 && x <= 2147483647) continue;
    const a = Math.abs(x);
    const t = a >= 1e12 || a < 1e-6 ? x.toExponential() : String(x);
    n += t.length + (/[.e]/.test(t) ? 0 : 2) - num.length;
  }
  return n;
}

function fingerprint(value) {
  const text = JSON.stringify(value);
  const known = fingerprint.known || (fingerprint.known = new Map());
  if (known.has(text)) return known.get(text);
  const str = canonJSON(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  if (known.size > 3) known.clear();
  known.set(text, (h >>> 0).toString(36));
  return known.get(text);
}

function mirrorTag(settings) {
  const m = {};
  Object.keys(LEGACY_FIELD).forEach((key) => {
    if (hasOwn(settings, LEGACY_FIELD[key])) m[LEGACY_FIELD[key]] = settings[LEGACY_FIELD[key]];
  });
  return fingerprint(m);
}

const MIRROR_FROM = "mirrorFrom";

function sameSettings(a, b) {
  return Object.keys(Object.assign({}, a, b)).every(
    (k) => k === MIRROR_FROM || (hasOwn(a, k) === hasOwn(b, k) && sameJSON(a[k], b[k]))
  );
}

function mirrorIsForeign(settings) {
  const any = Object.keys(LEGACY_FIELD).some((k) => hasOwn(settings, LEGACY_FIELD[k]));
  return any && settings[MIRROR_TAG] !== mirrorTag(settings);
}

function mirrorOf(key, value) {
  if (key !== TOPICS_KEY) return value;
  return value.map((t) => {
    if (!t || typeof t !== "object") return t;
    const copy = Object.assign({}, t);
    delete copy.videos;
    return copy;
  });
}

function withMirror(settings, kinds, tagHolds) {
  const base = Object.assign({}, settings);
  Object.keys(LEGACY_FIELD).forEach((k) => delete base[LEGACY_FIELD[k]]);
  delete base[MIRROR_TAG];
  const mirrored = {};
  Object.keys(LEGACY_FIELD).forEach((k) => (mirrored[k] = mirrorOf(k, kinds[k])));
  const tiers = [[TOPICS_KEY, STARS_KEY, BLOCKED_KEY], [TOPICS_KEY], []];
  for (let i = 0; i < tiers.length; i++) {
    const s = Object.assign({}, base);
    tiers[i].forEach((k) => {
      if (!isEmptyKind(mirrored[k])) s[LEGACY_FIELD[k]] = mirrored[k];
    });
    if (tiers[i].some((k) => hasOwn(s, LEGACY_FIELD[k]))) {
      const same =
        tagHolds &&
        hasOwn(settings, MIRROR_TAG) &&
        tiers[0].every((k) => sameJSON(s[LEGACY_FIELD[k]], settings[LEGACY_FIELD[k]]));
      s[MIRROR_TAG] = same ? settings[MIRROR_TAG] : mirrorTag(s);
    }
    if (i === tiers.length - 1 || fitsIn(SETTINGS_KEY, s, MIRROR_BUDGET)) return s;
  }
}

function foldLegacy(key, own, legacy) {
  let changed = false;
  if (key === TOPICS_KEY) {
    const out = Array.isArray(own) ? own.slice() : [];
    if (!Array.isArray(own)) changed = true;
    (Array.isArray(legacy) ? legacy : []).forEach((lt) => {
      if (!lt || typeof lt !== "object") return;
      const i = out.findIndex((t) => t && t.id === lt.id);
      if (i < 0) {
        out.push(lt);
        changed = true;
        return;
      }
      const t = Object.assign({}, out[i]);
      let grew = false;
      ["playlists", "videos"].forEach((list) => {
        const have = Array.isArray(t[list]) ? t[list] : [];
        const extra = (Array.isArray(lt[list]) ? lt[list] : []).filter(
          (x) => x && !have.some((y) => y && y.id === x.id)
        );
        if (extra.length) {
          t[list] = have.concat(extra);
          grew = true;
        }
      });
      if (!t.name && lt.name) {
        t.name = lt.name;
        grew = true;
      }
      if (grew) {
        out[i] = t;
        changed = true;
      }
    });
    return changed ? out : null;
  }
  const ok = own && typeof own === "object" && !Array.isArray(own);
  const out = Object.assign({}, ok ? own : {});
  if (!ok) changed = true;
  const from = legacy && typeof legacy === "object" ? legacy : {};
  Object.keys(from).forEach((k) => {
    const add =
      key === BLOCKED_KEY
        ? !hasOwn(out, k) || blockTime(from[k]) > blockTime(out[k])
        : !hasOwn(out, k);
    if (add) {
      out[k] = from[k];
      changed = true;
    }
  });
  return changed ? out : null;
}

function kindBase(res, key, foreign = mirrorIsForeign(res[SETTINGS_KEY])) {
  const s = res[SETTINGS_KEY];
  const own = res[key];
  const leg = hasOwn(s, LEGACY_FIELD[key]) ? s[LEGACY_FIELD[key]] : undefined;
  let v = own;
  if (own === undefined) v = leg;
  else if (leg !== undefined && foreign) v = foldLegacy(key, own, leg) || own;
  return syncValue({ [key]: v }, key);
}

const ITEM_CAP = 8192;

function restItems(res, key, fn, extras) {
  const s0 = res[SETTINGS_KEY] && typeof res[SETTINGS_KEY] === "object" ? res[SETTINGS_KEY] : null;
  const foreign = mirrorIsForeign(s0);
  const items = {};
  const kinds = {};
  const stuck = {};
  const edit = (v) => {
    const copy = JSON.parse(JSON.stringify(v));
    const out = fn(copy);
    return out === undefined ? copy : out;
  };
  Object.keys(LEGACY_FIELD).forEach((k) => {
    const plain = kindBase(res, k, false);
    let v = foreign ? kindBase(res, k, true) : plain;
    (extras || []).forEach((e) => {
      if (hasOwn(e, LEGACY_FIELD[k])) v = foldLegacy(k, v, e[LEGACY_FIELD[k]]) || v;
    });
    if (k === key) {
      let out = edit(v);
      if (v !== plain && syncBytes(k, out) > ITEM_CAP) {
        stuck[k] = { before: plain, after: (out = edit(plain)) };
      }
      items[k] = kinds[k] = out;
      return;
    }
    const write =
      res[k] === undefined
        ? hasOwn(s0, LEGACY_FIELD[k]) || !isEmptyKind(v)
        : !sameJSON(v, res[k]);
    if (write && syncBytes(k, v) > ITEM_CAP) {
      stuck[k] = true;
      v = plain;
    } else if (write) items[k] = v;
    kinds[k] = v;
  });
  const isStuck = Object.keys(stuck).length > 0;
  let s = s0;
  if (key === SETTINGS_KEY) {
    s = Object.assign({}, DEFAULT_SETTINGS, s0);
    const out = fn(s);
    if (out !== undefined) s = out;
  }
  if (!s) return { items, stuck: isStuck };
  if (!isStuck) {
    const want = withMirror(s, kinds, !foreign);
    if (key === SETTINGS_KEY || !sameSettings(want, s0)) {
      want[MIRROR_FROM] = fingerprint(s0);
      if (fitsItem(want, res, kinds) || key === SETTINGS_KEY) items[SETTINGS_KEY] = want;
    }
    return { items, stuck: false };
  }
  if (!key) return { items, stuck: true };
  const next = Object.assign({}, s);
  if (key !== SETTINGS_KEY) followField(next, key, kinds[key], stuck[key]);
  next[MIRROR_FROM] = fingerprint(s0);
  if (fitsItem(next, res, kinds) || key === SETTINGS_KEY) items[SETTINGS_KEY] = next;
  return { items, stuck: true };
}

function followField(next, key, value, change) {
  const field = LEGACY_FIELD[key];
  let v;
  if (!change) v = mirrorOf(key, value);
  else if (key === TOPICS_KEY) {
    const was = new Map(change.before.map((t) => [t && t.id, t]));
    const now = new Set(change.after.map((t) => t && t.id));
    v = (Array.isArray(next[field]) ? next[field] : []).filter(
      (t) => !(t && was.has(t.id) && !now.has(t.id))
    );
    change.after.forEach((t) => {
      if (!t || (was.has(t.id) && sameJSON(was.get(t.id), t))) return;
      const m = mirrorOf(TOPICS_KEY, [t])[0];
      const i = v.findIndex((x) => x && x.id === t.id);
      if (i < 0) return v.push(m);
      const listsOf = (x) => (x && Array.isArray(x.playlists) ? x.playlists : []);
      const kept = new Set(listsOf(t).map((pl) => pl && pl.id));
      const dropped = new Set(listsOf(was.get(t.id)).map((pl) => pl && pl.id).filter((id) => !kept.has(id)));
      const old = Object.assign({}, v[i], {
        playlists: listsOf(v[i]).filter((pl) => !(pl && dropped.has(pl.id))),
      });
      v[i] = (foldLegacy(TOPICS_KEY, [m], [old]) || [m])[0];
    });
  } else {
    const f = next[field];
    v = Object.assign({}, f && typeof f === "object" && !Array.isArray(f) ? f : {});
    Object.keys(change.before).forEach((k) => {
      if (!hasOwn(change.after, k)) delete v[k];
    });
    Object.keys(change.after).forEach((k) => {
      if (change.before[k] !== change.after[k]) v[k] = change.after[k];
    });
  }
  if (isEmptyKind(v)) delete next[field];
  else next[field] = v;
}

function fitsItem(next, res, kinds) {
  [BLOCKED_KEY, STARS_KEY, MIRROR_FROM, TOPICS_KEY].forEach((k) => {
    if (syncBytes(SETTINGS_KEY, next) <= ITEM_CAP) return;
    if (k === MIRROR_FROM) delete next[MIRROR_FROM];
    else if (hasOwn(next, LEGACY_FIELD[k]) && foldLegacy(k, kinds[k], next[LEGACY_FIELD[k]]) === null)
      delete next[LEGACY_FIELD[k]];
  });
  return syncBytes(SETTINGS_KEY, next) <= ITEM_CAP;
}

const SYNC_LOCK = "learntube-sync";
const LOCAL_LOCK_PREFIX = "learntube-local-";
const LOCK_MAX_MS = 5000;

const lockQueues = new Map();

function withLock(name, job, lost) {
  const queue = (lockQueues.get(name) || Promise.resolve()).then(
    () =>
      new Promise((next) => {
        let started = false;
        const run = () => {
          started = true;
          return new Promise((resolve) => {
            const release = () => {
              clearTimeout(timer);
              resolve();
              next();
            };
            const timer = setTimeout(() => {
              release();
              if (lost && !ctxAlive()) lost();
            }, LOCK_MAX_MS);
            try {
              job(release);
            } catch (e) {
              release();
              console.warn("[yt-rework] " + name + " write failed:", e && e.message);
            }
          });
        };
        const fallback = () => {
          if (!started) run();
        };
        try {
          navigator.locks
            .request(name, { signal: AbortSignal.timeout(LOCK_MAX_MS) }, run)
            .catch(fallback);
        } catch (_) {
          fallback();
        }
      })
  );
  lockQueues.set(name, queue);
}

const SYNC_FRESH_MS = 100;
const SYNC_FRESH_TRIES = 4;
const BACKGROUND_WRITE = "background";

function sameAsRead(key, value, read) {
  return key === SETTINGS_KEY ? !!read && sameSettings(value, read) : sameJSON(value, read);
}

function writeSync(key, fn, done, quiet) {
  const background = quiet === BACKGROUND_WRITE;
  const orphanedWrite = () => {
    if (!quiet) showUpdatedNotice();
    if (done) done(false);
  };
  if (!ctxAlive()) return orphanedWrite();
  withLock(SYNC_LOCK, (release) => {
    let tries = 0;
    const attempt = () => {
      if (!ctxAlive()) {
        release();
        return orphanedWrite();
      }
      const asked = performance.now();
      chrome.storage.sync.get(SYNC_KEYS, (res) => {
        if (performance.now() - asked > SYNC_FRESH_MS && ++tries < SYNC_FRESH_TRIES)
          return attempt();
        const extras = migrateExtras.slice();
        let rest;
        try {
          rest = restItems(res, key, fn, extras);
        } catch (e) {
          release();
          if (!background) console.warn("[yt-rework] " + key + " write not attempted:", e && e.message);
          if (done) done(false);
          return;
        }
        if (background && Object.keys(rest.items).every((k) => sameAsRead(k, rest.items[k], res[k]))) {
          release();
          if (!rest.stuck) dropExtras(extras);
          if (done) done(true);
          return;
        }
        chrome.storage.sync.set(rest.items, () => {
          const err = chrome.runtime.lastError;
          release();
          if (!err && !rest.stuck) dropExtras(extras);
          if (err) {
            if (!background) console.warn("[yt-rework] " + key + " write failed:", err.message);
            if (!quiet) showSyncNotice(syncFailureText(key, err));
          }
          if (done) done(!err);
        });
      });
    };
    attempt();
  }, orphanedWrite);
}

function writeLocal(key, change, done) {
  const finish = (ok) => {
    if (done) done(ok);
  };
  if (!ctxAlive()) return finish(false);
  withLock(LOCAL_LOCK_PREFIX + key, (release) => {
    if (!ctxAlive()) {
      release();
      return finish(false);
    }
    const failed = (why) => {
      release();
      console.warn("[yt-rework] " + key + " write failed:", why);
      finish(false);
    };
    chrome.storage.local.get({ [key]: {} }, (res) => {
      const readError = chrome.runtime.lastError;
      if (readError || !res) return failed(readError && readError.message);
      const map = res[key] || {};
      let changed;
      try {
        changed = change(map);
      } catch (e) {
        return failed(e && e.message);
      }
      if (!changed) {
        release();
        return finish(true);
      }
      chrome.storage.local.set({ [key]: map }, () => {
        const writeError = chrome.runtime.lastError;
        if (writeError) return failed(writeError.message);
        release();
        finish(true);
      });
    });
  });
}

const MIGRATE_RETRY_MS = 300;
const MIGRATE_TRIES = 20;
let migrateBusy = false;
let migrateAgain = false;
let migrateRefused = null;
let migrateExtras = [];

function dropExtras(done) {
  migrateExtras = migrateExtras.filter((e) => done.indexOf(e) < 0);
}

function needsMigrate(raw) {
  const s = raw[SETTINGS_KEY];
  if (!s || typeof s !== "object") return false;
  if (migrateRefused !== null && canonJSON(s) === migrateRefused) return false;
  return Object.keys(restItems(raw, null).items).length > 0;
}

function foldBack(prev, next) {
  if (!prev || typeof prev !== "object" || !mirrorIsForeign(prev)) return;
  if (next && typeof next === "object" && next[MIRROR_FROM] === fingerprint(prev)) return;
  const lost = Object.keys(LEGACY_FIELD).some(
    (key) =>
      hasOwn(prev, LEGACY_FIELD[key]) &&
      foldLegacy(key, kindBase(syncRaw, key), prev[LEGACY_FIELD[key]]) !== null
  );
  if (!lost) return;
  migrateExtras.push(prev);
  migrateLegacy();
}

function migrateLegacy(tries = 0) {
  if (migrateBusy && tries === 0) {
    migrateAgain = true;
    return;
  }
  migrateBusy = true;
  const finish = () => {
    migrateBusy = false;
    if (!migrateAgain) return;
    migrateAgain = false;
    migrateLegacy();
  };
  withLock(SYNC_LOCK, (release) => {
    if (!ctxAlive()) {
      release();
      return finish();
    }
    const asked = performance.now();
    chrome.storage.sync.get(SYNC_KEYS, (res) => {
      if (performance.now() - asked > SYNC_FRESH_MS) {
        release();
        if (tries < MIGRATE_TRIES)
          setTimeout(() => migrateLegacy(tries + 1), MIGRATE_RETRY_MS);
        else finish();
        return;
      }
      const extras = migrateExtras.slice();
      let rest;
      try {
        rest = restItems(res, null, null, extras);
      } catch (e) {
        release();
        console.warn("[yt-rework] tidying the synced store failed:", e && e.message);
        return finish();
      }
      if (Object.keys(rest.items).length === 0) {
        if (!rest.stuck) dropExtras(extras);
        release();
        return finish();
      }
      chrome.storage.sync.set(rest.items, () => {
        const err = chrome.runtime.lastError;
        release();
        if (err) {
          migrateRefused = canonJSON(res[SETTINGS_KEY]);
          console.warn("[yt-rework] tidying the synced store failed:", err.message);
        } else if (!rest.stuck) dropExtras(extras);
        finish();
      });
    });
  });
}

const SYNC_NOTICE_ID = "ytr-sync-notice";
const TOAST_BUTTON_CLASS = "ytr-toast-btn";
const SYNC_NOTICE_MS = 9000;
const SYNC_FULL_HINT = {
  [TOPICS_KEY]: "that Library change wasn't saved. Remove a few saved videos or delete a topic you've finished to make room.",
  [STARS_KEY]: "that rating wasn't saved. Clear a few star ratings to make room.",
  [BLOCKED_KEY]: "that channel wasn't blocked. Unblock a few in the LearnTube popup to make room.",
  [SETTINGS_KEY]: "that setting wasn't saved.",
};
let syncNoticeTimer = 0;

function syncFailureText(key, err) {
  const m = String((err && err.message) || "");
  if (/WRITE_OPERATIONS/i.test(m))
    return "Chrome sync is limiting how fast LearnTube can save, so that wasn't saved. Try again in a little while.";
  if (/quota/i.test(m))
    return "LearnTube's synced storage is full — " + SYNC_FULL_HINT[key];
  return "LearnTube couldn't save that change. Please try again.";
}

function showSyncNotice(text) {
  if (!reworkEnabled || !document.body) return;
  removeSavedToast();
  let note = document.getElementById(SYNC_NOTICE_ID);
  if (!note) {
    note = document.createElement("div");
    note.id = SYNC_NOTICE_ID;
    note.setAttribute("role", "status");
    note.addEventListener("click", removeSyncNotice);
    document.body.appendChild(note);
  }
  note.textContent = text;
  clearTimeout(syncNoticeTimer);
  syncNoticeTimer = setTimeout(removeSyncNotice, SYNC_NOTICE_MS);
}

function removeSyncNotice() {
  clearTimeout(syncNoticeTimer);
  const note = document.getElementById(SYNC_NOTICE_ID);
  if (note) note.remove();
}

const SAVED_TOAST_ID = "ytr-saved-toast";
const SAVED_TOAST_MS = 5000;
const SAVED_TOAST_UNDO_MS = 8000;
let savedToast = null;

function mastheadBottom() {
  const mast = document.getElementById("masthead-container");
  return mast ? Math.max(0, mast.getBoundingClientRect().bottom) : 0;
}

function inWindow(el) {
  const box = el.getBoundingClientRect();
  return box.bottom > mastheadBottom() && box.top < window.innerHeight && box.width > 0;
}

function focusInView(el) {
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest" });
  const clear = mastheadBottom() + 8;
  const top = el.getBoundingClientRect().top;
  if (top < clear) window.scrollBy(0, top - clear);
}

function removeSavedToast() {
  const t = savedToast;
  if (!t) return;
  savedToast = null;
  clearTimeout(t.timer);
  t.el.remove();
}

function armSavedToast(t) {
  clearTimeout(t.timer);
  t.timer = setTimeout(() => {
    if (savedToast === t) removeSavedToast();
  }, t.ms);
}

const SAVED_TOAST_NO_NEST =
  'a, button, label, summary, select, textarea, [role="button"], [role="link"], [role^="menu"], [role="option"], [role="checkbox"], [role="switch"], [role="tab"]';

function savedToastHost(node) {
  let host = node;
  for (let up = node.parentElement; up && up !== document.body; up = up.parentElement)
    if (up.matches(SAVED_TOAST_NO_NEST)) host = up;
  return host;
}

function placeSavedToast(anchor, spot) {
  const t = savedToast;
  if (!t) return;
  t.anchor = t.pop && anchor && anchor.isConnected ? anchor : null;
  const host = t.anchor ? savedToastHost(spot || t.anchor) : null;
  if (host) {
    if (host.nextSibling !== t.el) host.after(t.el);
  } else if (!t.el.isConnected) document.body.appendChild(t.el);
  if (t.pop && !t.el.matches(":popover-open")) {
    try {
      t.el.showPopover();
    } catch (_) {}
  }
}

function libraryToastSpot(anchor) {
  const row = anchor.closest(".ytr-lec");
  if (row) return row;
  const line = anchor.parentElement;
  return line && line.querySelector(":scope > input.ytr-input") ? line : anchor;
}

function placeLibraryToast(root, undoHadFocus) {
  const t = savedToast;
  if (!t || !t.library) return;
  let anchor = null;
  if (root && shownCourseId(root)) {
    const active = document.activeElement;
    if (!undoHadFocus && root.contains(active) && !t.el.contains(active)) anchor = active;
    if (!anchor && t.anchorKey) anchor = findLibraryControl(root, t.anchorKey);
    if (!anchor) anchor = root.querySelector(".ytr-back");
  }
  if (anchor) t.anchorKey = libraryControlKey(anchor);
  placeSavedToast(anchor, anchor && libraryToastSpot(anchor));
  const undo = undoHadFocus && t.el.querySelector("button");
  if (undo) undo.focus({ preventScroll: true });
}

function adoptChildrenAround(oldParent, keep, newParent, pivot, dropPivot) {
  for (const n of Array.from(oldParent.childNodes)) if (n !== keep) n.remove();
  const kids = Array.from(newParent.childNodes);
  const cut = pivot ? kids.indexOf(pivot) : kids.length;
  keep.before(...kids.slice(0, cut));
  keep.after(...kids.slice(dropPivot ? cut + 1 : cut));
}

function adoptAttributes(el, from) {
  for (const a of Array.from(el.attributes)) if (!from.hasAttribute(a.name)) el.removeAttribute(a.name);
  for (const a of Array.from(from.attributes))
    if (el.getAttribute(a.name) !== a.value) el.setAttribute(a.name, a.value);
}

function sameLibrarySpot(a, b) {
  return (
    !!b &&
    a.localName === b.localName &&
    a.className === b.className &&
    a.getAttribute("data-topic-id") === b.getAttribute("data-topic-id") &&
    a.getAttribute("data-pl-id") === b.getAttribute("data-pl-id")
  );
}

function renderLearningKeepingToast(root, kept) {
  const t = savedToast;
  const el = t && t.library && t.el.parentElement && root.contains(t.el.parentElement) ? t.el : null;
  if (!el) return renderLearningInto(root);
  const chain = [];
  for (let n = el.parentElement; n !== root; n = n.parentElement) chain.unshift(n);
  const indexIn = (n) => Array.prototype.indexOf.call(n.parentElement.children, n);
  const path = chain.map(indexIn);
  const spot = indexIn(el);
  const slots = new Set(kept.values());
  const fresh = document.createElement("div");
  renderLearningInto(fresh);
  const twins = [];
  let at = fresh;
  for (let i = 0; i < chain.length && at; i++) {
    const near = at.children[path[i]];
    const twin = sameLibrarySpot(chain[i], near)
      ? near
      : Array.from(at.children).find((c) => sameLibrarySpot(chain[i], c));
    at = twin && !slots.has(chain[i]) ? twin : null;
    twins.push(at);
  }
  if (!at) {
    root.replaceChildren(...fresh.childNodes);
    return;
  }
  let pivot = at.children[spot] || null;
  const anchor = t.anchorKey && findLibraryControl(fresh, t.anchorKey);
  if (anchor) {
    const host = savedToastHost(libraryToastSpot(anchor));
    if (host.parentElement === at) pivot = host.nextSibling;
  }
  let oldParent = root;
  let newParent = fresh;
  chain.forEach((keep, i) => {
    adoptChildrenAround(oldParent, keep, newParent, twins[i], true);
    adoptAttributes(keep, twins[i]);
    oldParent = keep;
    newParent = twins[i];
  });
  adoptChildrenAround(oldParent, el, newParent, pivot, false);
}

function showSavedToast(parts, opts) {
  removeSavedToast();
  if (!reworkEnabled || !document.body) return;
  const notice = document.getElementById(SYNC_NOTICE_ID);
  if (notice && !notice.querySelector("button")) removeSyncNotice();
  const el = document.createElement("div");
  el.id = SAVED_TOAST_ID;
  el.setAttribute("role", "status");
  const t = {
    el,
    timer: 0,
    ms: opts.undo ? SAVED_TOAST_UNDO_MS : SAVED_TOAST_MS,
    pop: typeof el.showPopover === "function",
    library: !!opts.library,
    undo: !!opts.undo,
    archive: !!opts.archive,
    anchor: null,
    anchorKey: null,
    row: null,
  };
  if (t.pop) el.setAttribute("popover", "manual");
  savedToast = t;
  el.addEventListener("mouseenter", () => clearTimeout(t.timer));
  el.addEventListener("focusin", () => clearTimeout(t.timer));
  el.addEventListener("mouseleave", () => {
    if (!el.contains(document.activeElement)) armSavedToast(t);
  });
  el.addEventListener("focusout", (e) => {
    if (!el.contains(e.relatedTarget) && !el.matches(":hover")) armSavedToast(t);
  });
  el.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  el.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    const back = t.anchor;
    removeSavedToast();
    if (back && back.isConnected) focusInView(back);
  });
  if (t.library) placeLibraryToast(document.getElementById(LEARNING_ROOT_ID), false);
  else {
    placeSavedToast(opts.anchor);
    t.row = t.anchor && t.anchor.closest("[data-ytr-vid]");
  }
  armSavedToast(t);
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (savedToast !== t) return;
      parts.forEach((p) =>
        el.append(typeof p === "string" ? p : makeEl("span", { text: p.user, attrs: { dir: "auto" } }))
      );
      if (!opts.undo) return;
      const undo = makeEl("button", { className: TOAST_BUTTON_CLASS, text: "Undo", attrs: { type: "button" } });
      undo.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (orphaned()) return;
        const hadFocus = el.contains(document.activeElement);
        const back = t.anchor;
        removeSavedToast();
        if (t.archive) return opts.undo(back, e);
        if (hadFocus && back && back.isConnected) focusInView(back);
        else if (hadFocus && t.library) focusVisibleLibraryControl();
        opts.undo(hadFocus);
      });
      el.append(undo);
    })
  );
}

function savedToastUndoable() {
  return !!savedToast && savedToast.undo;
}

function focusVisibleLibraryControl() {
  const root = document.getElementById(LEARNING_ROOT_ID);
  if (!root || !root.getClientRects().length) return;
  const controls = Array.from(root.querySelectorAll("[data-action], a[href]")).filter(
    (c) => c.tabIndex >= 0 && c.getClientRects().length > 0
  );
  const target =
    controls.find((c) => {
      const r = c.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= window.innerHeight;
    }) || controls[0];
  if (target) focusInView(target);
}

function savedFullParts(name, count) {
  if (!(count > SAVED_PER_TOPIC_MAX))
    return [
      { user: name },
      " already holds " + SAVED_PER_TOPIC_MAX + " saved videos. Remove one to save another.",
    ];
  return [
    { user: name },
    " already holds " + count + " saved videos, and a topic can hold " + SAVED_PER_TOPIC_MAX +
      ". Remove " + (count - SAVED_PER_TOPIC_MAX + 1) + " to save another.",
  ];
}

function savedGoneParts(name, restoring) {
  const tail = restoring
    ? " no longer exists, so the video wasn't put back."
    : " no longer exists, so the video wasn't saved.";
  return name ? [{ user: name }, tail] : ["That topic" + tail];
}

const UPDATED_NOTICE_TEXT = "LearnTube was updated or turned off — reload this tab.";

let updatedNoticeShown = false;

function showUpdatedNotice() {
  const up = document.getElementById(SYNC_NOTICE_ID);
  if (up && up.querySelector("button")) return;
  showSyncNotice(UPDATED_NOTICE_TEXT);
  const note = document.getElementById(SYNC_NOTICE_ID);
  if (!note) return;
  updatedNoticeShown = true;
  clearTimeout(syncNoticeTimer);
  const reload = document.createElement("button");
  reload.type = "button";
  reload.className = TOAST_BUTTON_CLASS;
  reload.textContent = "Reload";
  reload.addEventListener("click", (e) => {
    e.stopPropagation();
    location.reload();
  });
  note.appendChild(reload);
}

window.addEventListener("yt-navigate-finish", () => {
  if (!updatedNoticeShown && !ctxAlive()) showUpdatedNotice();
});

function readableTopics(topics) {
  const readable = (x) => !!x && typeof x.id === "string";
  return topics.filter(readable).map((t) =>
    Array.isArray(t.playlists) && !t.playlists.every(readable)
      ? Object.assign({}, t, { playlists: t.playlists.filter(readable) })
      : t
  );
}

function mutateTopics(fn, done, quiet) {
  writeSync(
    TOPICS_KEY,
    (topics) => {
      const s = { topics };
      fn(s);
      return s.topics;
    },
    done,
    quiet
  );
}

function newTopicId() {
  return "t_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
}

const SAVED_KEY = "saved";
const SAVED_PER_TOPIC_MAX = 50;
const SAVED_UNTITLED = "Saved video";

let savedCache = {};
let savedSeeded = false;
let localAnswered = false;
let savedIndexFor = null;
let savedIndexMap = new Map();
let savedMissingFor = [];
let savedMissingSet = new Set();

function topicSavedIds(topic) {
  const ids = new Set();
  (topic && Array.isArray(topic.videos) ? topic.videos : []).forEach((v) => {
    if (v && typeof v.id === "string" && v.id) ids.add(v.id);
  });
  return Array.from(ids);
}

function savedIndex() {
  if (savedIndexFor !== topicsCache) {
    savedIndexFor = topicsCache;
    savedIndexMap = new Map();
    topicsCache.forEach((t) => {
      topicSavedIds(t).forEach((id) => {
        const topics = savedIndexMap.get(id);
        if (topics) topics.push(t.id);
        else savedIndexMap.set(id, [t.id]);
      });
    });
  }
  return savedIndexMap;
}

function savedRecord(videoId) {
  const r = savedCache[videoId];
  return r && typeof r === "object" ? r : null;
}

function savedMissing() {
  if (savedMissingFor[0] !== topicsCache || savedMissingFor[1] !== savedCache) {
    savedMissingFor = [topicsCache, savedCache];
    savedMissingSet = new Set();
    if (savedSeeded)
      savedIndex().forEach((_, id) => {
        const r = savedRecord(id);
        if (!r || !r.title) savedMissingSet.add(id);
      });
  }
  return savedMissingSet;
}

function savedRecordFrom(cur, info) {
  const was = cur && typeof cur === "object" ? cur : {};
  return {
    title: (info && info.title) || was.title || "",
    by: (info && info.by) || was.by || "",
    at: typeof was.at === "number" ? was.at : Date.now(),
    done: !!was.done,
  };
}

function restoredRecord(record, cur) {
  const was = cur || {};
  return {
    title: record.title || was.title || "",
    by: record.by || was.by || "",
    at: typeof record.at === "number" ? record.at : savedRecordFrom(cur).at,
    done: !!record.done,
  };
}

function writeSavedRecord(videoId, opts) {
  if (!opts.info && !opts.record) return;
  writeLocal(SAVED_KEY, (saved) => {
    const cur = saved[videoId] && typeof saved[videoId] === "object" ? saved[videoId] : null;
    const rec = opts.record ? restoredRecord(opts.record, cur) : savedRecordFrom(cur, opts.info);
    if (cur && sameJSON(cur, rec)) return false;
    saved[videoId] = rec;
    return true;
  });
}

function saveVideoToTopic(topicId, videoId, opts, done) {
  if (!topicId || !videoId) return done(false, "");
  const known = topicsCache.find((x) => x.id === topicId);
  const knownIds = topicSavedIds(known);
  const limited = !opts.restore;
  if (limited && known && knownIds.indexOf(videoId) < 0 && knownIds.length >= SAVED_PER_TOPIC_MAX)
    return done("full", topicDisplayName(known), knownIds.length);
  let outcome = "gone";
  let name = known ? topicDisplayName(known) : "";
  let count = knownIds.length;
  mutateTopics(
    (s) => {
      outcome = "gone";
      const t = s.topics.find((x) => x && x.id === topicId);
      if (!t) return;
      name = topicDisplayName(t);
      const ids = topicSavedIds(t);
      count = ids.length;
      if (ids.indexOf(videoId) >= 0) outcome = "saved";
      else if (limited && ids.length >= SAVED_PER_TOPIC_MAX) outcome = "full";
      else {
        const list = Array.isArray(t.videos) ? t.videos : [];
        const at = typeof opts.at === "number" ? Math.max(0, Math.min(opts.at, list.length)) : list.length;
        list.splice(at, 0, { id: videoId });
        t.videos = list;
        outcome = "saved";
      }
    },
    (wrote) => {
      if (!wrote) return done(false, name);
      if (outcome === "saved") writeSavedRecord(videoId, opts);
      done(outcome, name, count);
    }
  );
}

function removeVideoFromTopic(topicId, videoId, done) {
  const rec = savedRecord(videoId);
  const record = rec ? Object.assign({}, rec) : null;
  let outcome = "gone";
  let name = "";
  let at = -1;
  mutateTopics(
    (s) => {
      outcome = "gone";
      at = -1;
      const t = s.topics.find((x) => x && x.id === topicId);
      if (!t) return;
      name = topicDisplayName(t);
      const list = Array.isArray(t.videos) ? t.videos : [];
      at = list.findIndex((v) => v && v.id === videoId);
      if (at < 0) {
        outcome = "absent";
        return;
      }
      t.videos = list.filter((v) => !(v && v.id === videoId));
      outcome = "removed";
    },
    (wrote) => done(wrote ? outcome : false, { name, at, record })
  );
}

function setSavedDone(videoId, done) {
  writeLocal(SAVED_KEY, (saved) => {
    if (!savedIndex().has(videoId)) return false;
    const cur = saved[videoId] && typeof saved[videoId] === "object" ? saved[videoId] : null;
    if (cur && !!cur.done === done) return false;
    const rec = savedRecordFrom(cur);
    rec.done = done;
    saved[videoId] = rec;
    return true;
  });
}

function fillSavedRecord(videoId, info) {
  if (!info || !info.title || !ctxAlive()) return;
  savedCache = Object.assign({}, savedCache, {
    [videoId]: savedRecordFrom(savedRecord(videoId), info),
  });
  writeLocal(SAVED_KEY, (saved) => {
    const cur = saved[videoId] && typeof saved[videoId] === "object" ? saved[videoId] : null;
    if ((cur && cur.title) || !savedIndex().has(videoId)) return false;
    saved[videoId] = savedRecordFrom(cur, info);
    return true;
  });
}

function orphanSavedIds(saved) {
  const live = savedIndex();
  return Object.keys(saved).filter((id) => !live.has(id));
}

function pruneOrphanSaved() {
  if (!topicsSeeded) return;
  if (!ctxAlive()) return;
  if (topicsCache.length === 0) return;
  if (orphanSavedIds(savedCache).length === 0) return;
  writeLocal(SAVED_KEY, (saved) => {
    if (topicsCache.length === 0) return false;
    const orphans = orphanSavedIds(saved);
    orphans.forEach((id) => delete saved[id]);
    return orphans.length > 0;
  });
}

function entriesOfList(topics, listId) {
  return topics.flatMap((t) =>
    (t && Array.isArray(t.playlists) ? t.playlists : []).filter((pl) => pl && pl.id === listId)
  );
}

function listEntry(topics, listId) {
  const sort = listSortOf(entriesOfList(topics, listId)[0]);
  return sort ? { id: listId, sort } : { id: listId };
}

function addPlaylistToTopic(topicId, listId, done) {
  if (!topicId || !listId) {
    if (done) done(false);
    return;
  }
  let ok = false;
  mutateTopics(
    (s) => {
      ok = false;
      const t = s.topics.find((x) => x.id === topicId);
      if (!t) return;
      t.playlists = Array.isArray(t.playlists) ? t.playlists : [];
      if (!t.playlists.some((p) => p && p.id === listId))
        t.playlists.push(listEntry(s.topics, listId));
      ok = true;
    },
    (wrote) => {
      if (ok && wrote) hydratePlaylistInBackground(listId);
      if (done) done(ok && wrote);
    }
  );
}

function createTopicWithPlaylist(name, listId, done) {
  if (!listId) {
    if (done) done(false);
    return;
  }
  const clean = (name || "").trim();
  mutateTopics(
    (s) => {
      s.topics.push({
        id: newTopicId(),
        name: clean,
        playlists: [listEntry(s.topics, listId)],
        videos: [],
      });
    },
    (wrote) => {
      if (wrote) hydratePlaylistInBackground(listId);
      if (done) done(wrote);
    }
  );
}

function sanitizePlaylistId(id) {
  const cleaned = (id || "").trim();
  return /^[A-Za-z0-9_-]{2,}$/.test(cleaned) ? cleaned : null;
}

function parsePlaylistId(raw) {
  const s = (raw || "").trim();
  if (!s) return null;
  try {
    const url = new URL(s);
    const list = url.searchParams.get("list");
    if (list) return sanitizePlaylistId(list);
  } catch (_) {
  }
  const m = s.match(/[?&]?list=([^&\s]+)/);
  if (m) return sanitizePlaylistId(m[1]);
  return sanitizePlaylistId(s);
}

const PROGRESS_KEY = "progress";
const WATCHED_RATIO = 0.95;

function playlistSurface() {
  if (location.pathname === "/playlist")
    return document.querySelector(
      'ytd-browse[page-subtype="playlist"]:not([hidden])'
    );
  if (location.pathname === "/watch")
    return document.querySelector("ytd-watch-flexy:not([hidden])");
  return null;
}

const PLAYLIST_PAGE_ROWS = "ytd-playlist-video-renderer, yt-lockup-view-model";
const PLAYLIST_PANEL_ROWS = "ytd-playlist-panel-video-renderer";
const PLAYLIST_ROW_CONTINUATION =
  ":is(yt-item-section-renderer, ytd-item-section-renderer, ytd-playlist-video-list-renderer) :is(yt-continuation-item-view-model, ytd-continuation-item-renderer)";
const CONTINUATION = "ytd-continuation-item-renderer, yt-continuation-item-view-model";
const PLAYLIST_ALERTS = '#alerts > *, [class*="alert" i]';

function playlistHeaderCount(surface) {
  const byline = surface.querySelector(
    "ytd-playlist-byline-renderer .byline-item"
  );
  const items = [
    surface.querySelector(
      "ytd-playlist-sidebar-primary-info-renderer #stats > *"
    ),
    byline && !byline.closest("[hidden]") ? byline : null,
  ];
  let count = null;
  for (const item of items) {
    const nums = item
      ? [...item.children].filter(
          (el) =>
            el.tagName === "SPAN" &&
            /^\d[\d\s.,'’]*$/.test(el.textContent.trim())
        )
      : [];
    if (nums.length !== 1) continue;
    const n = Number(nums[0].textContent.replace(/\D/g, ""));
    if (count !== null && n !== count) return null;
    count = n;
  }
  return count;
}

let progressCache = {};

function currentListId() {
  try {
    return new URL(location.href).searchParams.get("list");
  } catch (_) {
    return null;
  }
}

function hrefParam(href, name) {
  if (!href) return null;
  try {
    return new URL(href, location.origin).searchParams.get(name);
  } catch (_) {
    return null;
  }
}

function videoIdFromHref(href) {
  if (!href) return null;
  try {
    const u = new URL(href, location.origin);
    const v = u.searchParams.get("v");
    if (v) return v;
  } catch (_) {
  }
  const m = href.match(/[?&]v=([^&]+)/);
  return m ? m[1] : null;
}

function rowLinkUrl(href) {
  if (!href) return null;
  try {
    return new URL(href, location.origin);
  } catch (_) {
    return null;
  }
}

function rowPartWithId(row, id, selector) {
  return document.getElementById(id) ? row.querySelector(selector) : null;
}

function playlistRowLinkFor(renderer) {
  return (
    rowPartWithId(renderer, "thumbnail", "a:is(#thumbnail)[href]") ||
    rowPartWithId(renderer, "wc-endpoint", "a:is(#wc-endpoint)[href]") ||
    renderer.querySelector("a[href*='watch']")
  );
}

function progressBarFor(renderer) {
  if (!renderer.querySelector(':is(#progress), [class*="ProgressBarSegment" i]')) return null;
  return (
    renderer.querySelector("ytd-thumbnail-overlay-resume-playback-renderer :is(#progress)") ||
    renderer.querySelector("yt-thumbnail-overlay-progress-bar-view-model :is(#progress)") ||
    renderer.querySelector(":is(#progress).ytd-thumbnail-overlay-resume-playback-renderer") ||
    renderer.querySelector('[class*="ProgressBarSegment" i]')
  );
}

function progressRatioOf(bar) {
  if (!bar) return 0;
  const w = bar.style && bar.style.width;
  if (w && w.endsWith("%")) {
    const n = parseFloat(w);
    return isFinite(n) ? Math.max(0, Math.min(1, n / 100)) : 0;
  }
  const parent = bar.parentElement;
  if (parent && parent.offsetWidth > 0) {
    return Math.max(0, Math.min(1, bar.offsetWidth / parent.offsetWidth));
  }
  return 0;
}

function playlistVideoTitleElementFor(renderer) {
  return (
    rowPartWithId(renderer, "video-title", "a:is(#video-title)") ||
    rowPartWithId(renderer, "video-title", ":is(#video-title)") ||
    renderer.querySelector(
      ":is(.yt-lockup-metadata-view-model__title, .ytLockupMetadataViewModelTitle)"
    )
  );
}

function playlistVideoTitleOf(el) {
  const raw = el ? el.textContent : "";
  if (!raw) return null;
  const t = /\s\s|[^\S ]/.test(raw) ? raw.replace(/\s+/g, " ").trim() : raw.trim();
  return t || null;
}

function durationBadgeFor(renderer) {
  return (
    rowPartWithId(
      renderer,
      "text",
      "ytd-thumbnail-overlay-time-status-renderer :is(#text)"
    ) ||
    renderer.querySelector(
      'ytd-thumbnail-overlay-time-status-renderer [class*="time-status" i]'
    ) ||
    renderer.querySelector(":is(.badge-shape__text, .ytBadgeShapeText)")
  );
}

function durationBadgeByClassFor(renderer) {
  return renderer.querySelector('[class*="thumbnailBadge" i] [class*="text" i]');
}

const DURATION = /^\d{1,2}(:\d{2}){1,2}$/;

function playlistVideoDurationOf(el) {
  const label = el && el.textContent ? el.textContent.trim() : "";
  return DURATION.test(label) ? label : null;
}

function playlistIndexElementFor(renderer) {
  return rowPartWithId(renderer, "index", ":is(#index)");
}

function playlistVideoOrderOf(el, url) {
  let n = parseInt(el ? el.textContent : "", 10);
  if (!(n > 0)) n = parseInt(url.searchParams.get("index"), 10);
  return n > 0 ? n : null;
}

function sameProgressVideos(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id ||
      !!x.watched !== !!y.watched ||
      x.ratio !== y.ratio ||
      (x.title || "") !== (y.title || "") ||
      (x.duration || "") !== (y.duration || "") ||
      (x.order || 0) !== (y.order || 0)
    )
      return false;
  }
  return true;
}

function linesUp(prev, fresh) {
  let last = 0;
  for (let i = 0; i < fresh.length; i++) {
    const f = fresh[i];
    const p = prev[i] || f;
    const same =
      p.id === f.id &&
      f.ratio <= p.ratio &&
      !!f.watched <= !!p.watched &&
      (f.title || p.title) === p.title &&
      (f.duration || p.duration) === p.duration &&
      (f.order || p.order) === p.order &&
      !(p.order < last);
    if (!same) return false;
    last = p.order || last;
  }
  return true;
}

function mergeProgressVideos(prev, freshVideos, complete) {
  const freshById = new Map(freshVideos.map((v) => [v.id, v]));
  let merged = [];
  const used = new Set();
  prev.forEach((p) => {
    const f = freshById.get(p.id);
    if (f) {
      const v = Object.assign({}, f);
      if (!v.title && p.title) v.title = p.title;
      if (!v.duration && p.duration) v.duration = p.duration;
      v.watched = !!f.watched || !!p.watched;
      v.ratio = Math.max(f.ratio || 0, p.ratio || 0);
      const becameWatched = !p.watched && !!f.watched;
      if (!("done" in v) && "done" in p && !(becameWatched && p.done === false))
        v.done = p.done;
      if (!v.order && p.order) v.order = p.order;
      merged.push(v);
    } else {
      merged.push(p);
    }
    used.add(p.id);
  });
  freshVideos.forEach((f) => {
    if (!used.has(f.id)) merged.push(f);
  });
  if (complete) merged = merged.filter((v) => freshById.has(v.id));
  if (merged.length > 1 && freshVideos.some((v) => typeof v.order === "number")) {
    let anchor = 0;
    merged = merged
      .map((v, i) => {
        if (freshById.has(v.id) && typeof v.order === "number") anchor = v.order;
        return { v, key: anchor, i };
      })
      .sort((a, b) => a.key - b.key || a.i - b.i)
      .map((x) => x.v);
  }
  return merged;
}

function mergeProgressRecord(stored, freshVideos, title, complete) {
  const prevRec = stored || {};
  const prev = Array.isArray(prevRec.videos) ? prevRec.videos : [];
  const newTitle = (title && title.trim()) || prevRec.title || "";
  const lined = (!complete || prev.length <= freshVideos.length) && linesUp(prev, freshVideos);
  if (lined && prev.length >= freshVideos.length && (prevRec.title || "") === newTitle) return null;
  const merged = lined
    ? prev.concat(freshVideos.slice(prev.length))
    : mergeProgressVideos(prev, freshVideos, complete);
  if (!lined && (prevRec.title || "") === newTitle && sameProgressVideos(prev, merged)) return null;
  const next = {
    updatedAt: Date.now(),
    title: newTitle,
    videos: merged,
  };
  if (Array.isArray(prevRec.own)) next.own = prevRec.own;
  return next;
}

function writePlaylistProgress(listId, freshVideos, title, complete) {
  if (!ctxAlive()) return false;
  if (!mergeProgressRecord(progressCache[listId], freshVideos, title, complete))
    return false;
  writeLocal(PROGRESS_KEY, (progress) => {
    const rec = mergeProgressRecord(progress[listId], freshVideos, title, complete);
    if (!rec) return false;
    progress[listId] = rec;
    return true;
  });
  return true;
}

function mutateVideoDone(listId, videoId, done) {
  writeLocal(PROGRESS_KEY, (progress) => {
    const rec = progress[listId];
    if (!rec || !Array.isArray(rec.videos)) return false;
    const v = rec.videos.find((x) => x.id === videoId);
    if (!v) return false;
    const nextDone = done ? true : v.watched ? false : undefined;
    if (v.done === nextDone) return false;
    if (nextDone === undefined) delete v.done;
    else v.done = nextDone;
    rec.updatedAt = Date.now();
    return true;
  });
}

function orphanListIds(progress) {
  const live = new Set();
  topicsCache.forEach((t) => {
    (Array.isArray(t.playlists) ? t.playlists : []).forEach((pl) => {
      if (pl && pl.id) live.add(pl.id);
    });
  });
  return Object.keys(progress).filter((id) => !live.has(id));
}

function pruneOrphanProgress() {
  if (!topicsSeeded) return;
  if (!ctxAlive()) return;
  if (topicsCache.length === 0) return;
  if (orphanListIds(progressCache).length === 0) return;
  writeLocal(PROGRESS_KEY, (progress) => {
    if (topicsCache.length === 0) return false;
    const orphans = orphanListIds(progress);
    orphans.forEach((id) => delete progress[id]);
    return orphans.length > 0;
  });
}

const PRUNE_AFTER_CHANGE_MS = 30000;
let pruneTimer = 0;

function pruneOrphansLater() {
  clearTimeout(pruneTimer);
  pruneTimer = setTimeout(() => {
    pruneOrphanProgress();
    pruneOrphanSaved();
  }, PRUNE_AFTER_CHANGE_MS);
}

function scrapePlaylistTitle(surface, listId) {
  const selectors = [
    "ytd-playlist-sidebar-primary-info-renderer #title yt-formatted-string",
    "ytd-playlist-sidebar-primary-info-renderer #title",
    "ytd-playlist-header-renderer #title yt-formatted-string",
    "ytd-playlist-header-renderer #title-display",
    "yt-page-header-view-model h1",
    ".page-header-view-model-wiz__page-header-title h1",
    "ytd-playlist-panel-renderer #header-description #title",
    "ytd-playlist-panel-renderer .title.ytd-playlist-panel-renderer",
  ];
  for (let i = 0; i < selectors.length; i++) {
    const els = surface.querySelectorAll(selectors[i]);
    for (let j = 0; j < els.length; j++) {
      const el = els[j];
      if (el.closest("[hidden]")) continue;
      const a = el.closest("a[href]") || el.querySelector("a[href]");
      if (a && hrefParam(a.getAttribute("href"), "list") !== listId) continue;
      const t = el.textContent ? el.textContent.trim() : "";
      if (t) return t;
    }
  }
  if (location.pathname.indexOf("/playlist") === 0) {
    const dt = (document.title || "")
      .replace(/^\(\d+\)\s*/, "")
      .replace(/\s*[-–—]\s*YouTube\s*$/, "")
      .trim();
    if (dt) return dt;
  }
  return null;
}

function isTrackedList(listId) {
  if (!listId) return false;
  return topicsCache.some((t) => Array.isArray(t.playlists) && t.playlists.some((p) => p && p.id === listId));
}

const PLAYLIST_ANY_ROWS = PLAYLIST_PAGE_ROWS + ", " + PLAYLIST_PANEL_ROWS;
const ROW_LOOKUP_ANCESTOR_TAGS =
  "ytd-thumbnail-overlay-resume-playback-renderer, yt-thumbnail-overlay-progress-bar-view-model, ytd-thumbnail-overlay-time-status-renderer";
let playlistRowsKnown = new WeakMap();
let playlistRowsRootSeen = null;
let playlistRowsEdited = false;
const playlistRowEdits = new MutationObserver(forgetEditedPlaylistRows);

function forgetPlaylistRowsIn(el) {
  const rows = el.firstElementChild ? el.querySelectorAll(PLAYLIST_ANY_ROWS) : [];
  for (const row of rows) playlistRowsKnown.delete(row);
  if (el.matches(PLAYLIST_ANY_ROWS)) playlistRowsKnown.delete(el);
  else if (!rows.length) return;
  playlistRowsEdited = true;
}

function forgetEditedPlaylistRows(records) {
  let top = null;
  for (const rec of records) {
    const node = rec.target;
    if (top && top.contains(node)) continue;
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    top = el && topRow(el, PLAYLIST_ANY_ROWS);
    if (top) forgetPlaylistRowsIn(top);
    for (const moved of [...rec.addedNodes, ...rec.removedNodes])
      if (moved.nodeType === Node.ELEMENT_NODE) forgetPlaylistRowsIn(moved);
  }
}

function playlistRowsKnownIn(root) {
  if (root.closest(ROW_LOOKUP_ANCESTOR_TAGS)) {
    dropPlaylistRowsKnown();
    return null;
  }
  if (playlistRowsRootSeen === root) {
    forgetEditedPlaylistRows(playlistRowEdits.takeRecords());
    return playlistRowsKnown;
  }
  dropPlaylistRowsKnown();
  playlistRowsRootSeen = root;
  playlistRowEdits.observe(root, {
    childList: true,
    subtree: true,
    attributeFilter: ["href", "id", "class", "style", "hidden"],
    characterData: true,
  });
  return playlistRowsKnown;
}

function dropPlaylistRowsKnown() {
  if (!playlistRowsRootSeen) return;
  playlistRowEdits.disconnect();
  playlistRowsKnown = new WeakMap();
  playlistRowsRootSeen = null;
  playlistScraped = null;
}

function followsKnownOrder(rec, videos) {
  const known = new Map();
  (rec && Array.isArray(rec.videos) ? rec.videos : []).forEach((v, i) => {
    if (typeof v.order === "number") known.set(v.id, i);
  });
  let last = -1;
  return videos.every((v) => {
    if (!known.has(v.id)) return true;
    const follows = known.get(v.id) > last;
    last = known.get(v.id);
    return follows;
  });
}

let playlistScrapeReadout = "";

function readPlaylistRow(row, onPlaylistPage) {
  const link = playlistRowLinkFor(row);
  const href = link && link.getAttribute("href");
  const url = rowLinkUrl(href);
  const list = url && url.searchParams.get("list");
  const id = url && (url.searchParams.get("v") || videoIdFromHref(href));
  if (!list || !id) return { list, video: null, steady: true };
  const bar = progressBarFor(row);
  const ratio = progressRatioOf(bar);
  const video = { id, watched: ratio >= WATCHED_RATIO, ratio };
  const title = playlistVideoTitleOf(playlistVideoTitleElementFor(row));
  if (title) video.title = title;
  const duration = playlistVideoDurationOf(durationBadgeFor(row) || durationBadgeByClassFor(row));
  if (duration) video.duration = duration;
  const order = playlistVideoOrderOf(onPlaylistPage ? playlistIndexElementFor(row) : null, url);
  if (order) video.order = order;
  return { list, video, steady: !bar || bar.style.width.endsWith("%") };
}

function playlistRowsRoot(surface, renderers, onPlaylistPage) {
  if (onPlaylistPage) return surface;
  const panel = renderers[0].closest("ytd-playlist-panel-renderer");
  return panel && panel.contains(renderers[renderers.length - 1]) ? panel : null;
}

let playlistScraped = null;

function scrapePlaylistPage() {
  if (!reworkEnabled) return;
  if (!ctxAlive()) return;
  const listId = currentListId();
  if (!listId) return;
  if (!topicsSeeded || !progressSeeded || !isTrackedList(listId)) return;
  const surface = playlistSurface();
  if (!surface) return;
  const onPlaylistPage = location.pathname === "/playlist";

  const renderers = surface.querySelectorAll(
    onPlaylistPage ? PLAYLIST_PAGE_ROWS : PLAYLIST_PANEL_ROWS
  );
  if (onPlaylistPage) playlistRowsScraped = listId + ":" + renderers.length;
  if (renderers.length === 0) return;

  const root = playlistRowsRoot(surface, renderers, onPlaylistPage);
  const known = root && playlistRowsKnownIn(root);
  const title = scrapePlaylistTitle(surface, listId);
  const before = playlistScraped;
  const count = onPlaylistPage ? playlistHeaderCount(surface) : null;
  const wholeList =
    count !== null && !surface.querySelector(PLAYLIST_ROW_CONTINUATION) && !surface.querySelector(PLAYLIST_ALERTS);
  const inputs = [root, listId, title, progressCache, renderers.length, renderers[0], count, wholeList];
  if (known && before && !playlistRowsEdited && inputs.every((v, i) => v === before[i])) return !!title;
  playlistRowsEdited = false;
  playlistScraped = null;

  const seen = new Set();
  let videos = [];
  let unreadable = false;
  let steady = true;
  for (const row of renderers) {
    let read = known && known.get(row);
    if (!read) {
      read = readPlaylistRow(row, onPlaylistPage);
      if (!read.steady) steady = false;
      else if (known) known.set(row, read);
    }
    if (read.list !== listId || !read.video) {
      if (!read.list || read.list === listId) unreadable = true;
    } else if (!seen.has(read.video.id)) {
      seen.add(read.video.id);
      videos.push(read.video);
    }
  }
  if (videos.length === 0) return;
  if (!onPlaylistPage && !followsKnownOrder(progressCache[listId], videos))
    videos = videos.map((v) => {
      const copy = Object.assign({}, v);
      delete copy.order;
      return copy;
    });

  const complete =
    wholeList && !unreadable && count === videos.length && videos.every((v, i) => v.order === i + 1);

  const fresh = writePlaylistProgress(listId, videos, title, complete);
  playlistScraped = !fresh && steady ? inputs : null;
  const readout = JSON.stringify([listId, videos, title, complete]);
  const settled = !fresh && !!title && readout === playlistScrapeReadout;
  playlistScrapeReadout = readout;
  return settled;
}

let playlistRowsScraped = "";
const playlistRowObserver = makeDecorateObserver(
  playlistSurface,
  () => {
    const s = location.pathname === "/playlist" ? playlistSurface() : null;
    if (!s) return;
    const n = s.querySelectorAll(PLAYLIST_PAGE_ROWS).length;
    if (currentListId() + ":" + n !== playlistRowsScraped) scrapePlaylistPage();
  },
  () =>
    reworkEnabled &&
    location.pathname === "/playlist" &&
    isTrackedList(currentListId()) &&
    ctxAlive()
);

const READ_WHILE_LOADING_AFTER_MS = 1500;
let scrapeHoldUntil = 0;
window.addEventListener("popstate", () => {
  scrapeHoldUntil = Date.now() + 4000;
});
const scrapePlaylistPageWithRetry = makeBoundedRetry(
  () => {
    const listId = currentListId();
    if (
      onSearchRoute() ||
      !listId ||
      (topicsSeeded && !isTrackedList(listId)) ||
      !ctxAlive()
    ) {
      playlistRowObserver.disconnect();
      const mayComeBack =
        !listId && reworkEnabled && ctxAlive() && playlistRowsRootSeen && playlistRowsRootSeen.isConnected;
      if (!mayComeBack) dropPlaylistRowsKnown();
      return true;
    }
    if (document.readyState === "loading" && performance.now() < READ_WHILE_LOADING_AFTER_MS) return false;
    const settled = scrapePlaylistPage();
    if (reworkEnabled && location.pathname === "/playlist")
      playlistRowObserver.connect();
    else {
      playlistRowObserver.disconnect();
      if (!reworkEnabled) dropPlaylistRowsKnown();
    }
    return settled && Date.now() >= scrapeHoldUntil ? "idle" : false;
  },
  250,
  4000,
  3
);

document.addEventListener("DOMContentLoaded", scrapePlaylistPageWithRetry);
window.addEventListener("popstate", scrapePlaylistPageWithRetry);
window.addEventListener("yt-navigate-finish", scrapePlaylistPageWithRetry);

const PLAYLIST_FETCH_MAX = 3;

const HYDRATE_RETRY_MS = 7 * 24 * 60 * 60 * 1000;

const hydratedLists = new Set();

function extractYtInitialData(html) {
  let from = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    const key = html.indexOf("ytInitialData", from);
    if (key < 0) return null;
    from = key + 13;
    const eq = html.indexOf("=", key);
    const start = eq < 0 ? -1 : html.indexOf("{", eq);
    if (start < 0 || start - eq > 4) continue;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < html.length; i++) {
      const c = html[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === "{") depth += 1;
      else if (c === "}") {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(html.slice(start, i + 1));
          } catch (_) {
            break;
          }
        }
      }
    }
  }
  return null;
}

function collectRenderers(node, keys, out, depth) {
  if (!node || typeof node !== "object" || depth > 30 || out.length >= 500)
    return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++)
      collectRenderers(node[i], keys, out, depth + 1);
    return;
  }
  for (const k in node) {
    const v = node[k];
    if (keys.indexOf(k) >= 0 && v && typeof v === "object")
      out.push({ key: k, value: v });
    else collectRenderers(v, keys, out, depth + 1);
  }
}

function ytTextOf(node) {
  if (!node || typeof node !== "object") return null;
  if (typeof node.simpleText === "string") {
    const s = node.simpleText.replace(/\s+/g, " ").trim();
    if (s) return s;
  }
  if (!Array.isArray(node.runs)) return null;
  const t = node.runs
    .map((r) => (r && typeof r.text === "string" ? r.text : ""))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return t || null;
}

function resumeRatioOf(renderer) {
  const ovs = Array.isArray(renderer.thumbnailOverlays)
    ? renderer.thumbnailOverlays
    : [];
  for (let i = 0; i < ovs.length; i++) {
    const p = ovs[i] && ovs[i].thumbnailOverlayResumePlaybackRenderer;
    const pct = p && p.percentDurationWatched;
    if (typeof pct === "number" && isFinite(pct))
      return Math.max(0, Math.min(1, pct / 100));
  }
  return 0;
}

function durationOrNull(label) {
  const s = typeof label === "string" ? label.replace(/\s+/g, " ").trim() : "";
  return s && DURATION.test(s) ? s : null;
}

function lockupDurationOf(lockup) {
  const overlays =
    lockup.contentImage &&
    lockup.contentImage.thumbnailViewModel &&
    Array.isArray(lockup.contentImage.thumbnailViewModel.overlays)
      ? lockup.contentImage.thumbnailViewModel.overlays
      : [];
  for (let i = 0; i < overlays.length; i++) {
    const bottom = overlays[i] && overlays[i].thumbnailBottomOverlayViewModel;
    const badges = bottom && Array.isArray(bottom.badges) ? bottom.badges : [];
    for (let j = 0; j < badges.length; j++) {
      const b = badges[j] && badges[j].thumbnailBadgeViewModel;
      const d = durationOrNull(b && b.text);
      if (d) return d;
    }
  }
  return null;
}

function videoFromLockup(lockup) {
  if (lockup.contentType !== "LOCKUP_CONTENT_TYPE_VIDEO") return null;
  const id = typeof lockup.contentId === "string" ? lockup.contentId : null;
  if (!id) return null;
  const video = { id, watched: false, ratio: 0 };
  const meta = lockup.metadata && lockup.metadata.lockupMetadataViewModel;
  const raw = meta && meta.title && meta.title.content;
  const title =
    typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (title) video.title = title;
  const dur = lockupDurationOf(lockup);
  if (dur) video.duration = dur;
  return video;
}

function videoFromPlaylistRenderer(r) {
  const id = r && typeof r.videoId === "string" ? r.videoId : null;
  if (!id) return null;
  const ratio = resumeRatioOf(r);
  const video = { id, watched: ratio >= WATCHED_RATIO, ratio };
  const title = ytTextOf(r.title);
  if (title) video.title = title;
  const dur = durationOrNull(ytTextOf(r.lengthText));
  if (dur) video.duration = dur;
  return video;
}

const PLAYLIST_ROW_KEYS = ["lockupViewModel", "playlistVideoRenderer"];

function playlistVideosFromData(data) {
  const rows = [];
  collectRenderers(data, PLAYLIST_ROW_KEYS, rows, 0);
  const seen = new Set();
  const videos = [];
  rows.forEach((row) => {
    const v =
      row.key === "lockupViewModel"
        ? videoFromLockup(row.value)
        : videoFromPlaylistRenderer(row.value);
    if (!v || seen.has(v.id)) return;
    seen.add(v.id);
    v.order = videos.length + 1;
    videos.push(v);
  });
  return videos;
}

function playlistTitleFromData(data) {
  const meta = data && data.metadata && data.metadata.playlistMetadataRenderer;
  if (meta && typeof meta.title === "string" && meta.title.trim())
    return meta.title.trim();
  const heads = [];
  collectRenderers(data, ["playlistHeaderRenderer"], heads, 0);
  const ht = heads.length ? ytTextOf(heads[0].value.title) : null;
  if (ht) return ht;
  const pages = [];
  collectRenderers(data, ["pageHeaderRenderer"], pages, 0);
  const pt =
    pages.length && typeof pages[0].value.pageTitle === "string"
      ? pages[0].value.pageTitle.trim()
      : "";
  return pt || null;
}

function hydratePlaylistInBackground(listId) {
  if (!reworkEnabled || !listId || hydratedLists.has(listId)) return;
  hydratedLists.add(listId);
  runWhenIdle(() => {
    if (!ctxAlive()) return;
    fetch(playlistUrl(listId), {
      credentials: "same-origin",
      headers: { Accept: "text/html" },
    })
      .then((res) => {
        if (res && res.ok) return res.text();
        if (res && (res.status === 404 || res.status === 410)) return null;
        throw new Error("temporary playlist fetch failure");
      })
      .then((html) => absorbPlaylistHtml(listId, html))
      .catch(() => {
      });
  });
}

const ABSORB_DEFER_MAX = 40;
function absorbPlaylistHtml(listId, html, deferrals) {
  if (!ctxAlive()) return;
  if (onSearchRoute()) {
    const n = (deferrals || 0) + 1;
    if (n > ABSORB_DEFER_MAX) return;
    setTimeout(
      () => runWhenIdle(() => absorbPlaylistHtml(listId, html, n)),
      BACKFILL_DEFER_MS
    );
    return;
  }
  try {
    const data = html ? extractYtInitialData(html) : null;
    const videos = data ? playlistVideosFromData(data) : [];
    if (videos.length === 0) {
      markHydrateFailed(listId);
      return;
    }
    writePlaylistProgress(listId, videos, playlistTitleFromData(data));
  } catch {
  }
}

function markHydrateFailed(listId) {
  writeLocal(PROGRESS_KEY, (progress) => {
    const prev = progress[listId] || {};
    if (Array.isArray(prev.videos) && prev.videos.length > 0) return false;
    progress[listId] = {
      updatedAt: Date.now(),
      title: prev.title || "",
      videos: [],
      hydrateFailed: Date.now(),
    };
    return true;
  });
}

let progressSeeded = false;
let backfillRan = false;

let documentDoomed = false;

function isNonHydratableListId(id) {
  return /^RD/.test(id) || id === "WL" || id === "LL";
}

function listIdsMissingScrape() {
  const now = Date.now();
  const out = [];
  topicsCache.forEach((t) => {
    (Array.isArray(t.playlists) ? t.playlists : []).forEach((pl) => {
      if (!pl || !pl.id || hydratedLists.has(pl.id) || out.includes(pl.id))
        return;
      if (isNonHydratableListId(pl.id)) return;
      const rec = progressCache[pl.id];
      if (rec && Array.isArray(rec.videos) && rec.videos.length > 0) return;
      if (
        rec &&
        typeof rec.hydrateFailed === "number" &&
        now - rec.hydrateFailed < HYDRATE_RETRY_MS
      )
        return;
      out.push(pl.id);
    });
  });
  return out;
}

const BACKFILL_DEFER_MS = 3000;
const BACKFILL_DEFER_MAX = 40;
function runWhenIdle(fn) {
  if (typeof requestIdleCallback === "function")
    requestIdleCallback(fn, { timeout: 2000 });
  else setTimeout(fn, 0);
}
function backfillMissingPlaylistScrapes() {
  if (backfillRan || !reworkEnabled || !topicsSeeded || !progressSeeded) return;
  if (documentDoomed) return;
  backfillRan = true;
  let deferrals = 0;
  const step = (n) => {
    if (n >= PLAYLIST_FETCH_MAX || documentDoomed || !ctxAlive()) return;
    if (onSearchRoute()) {
      if (++deferrals > BACKFILL_DEFER_MAX) return;
      setTimeout(() => step(n), BACKFILL_DEFER_MS);
      return;
    }
    deferrals = 0;
    const id = listIdsMissingScrape()[0];
    if (!id) return;
    hydratePlaylistInBackground(id);
    setTimeout(() => step(n + 1), 1500);
  };
  setTimeout(() => step(0), 2000);
}

function isLectureComplete(v) {
  return !!v && (typeof v.done === "boolean" ? v.done : !!v.watched);
}

const SORT_REVERSED = "reversed";
const SORT_NUMBER = "number";
const SORT_OWN = "own";
const LIST_SORTS = [SORT_REVERSED, SORT_NUMBER, SORT_OWN];

function listSortOf(pl) {
  return pl && LIST_SORTS.includes(pl.sort) ? pl.sort : "";
}

const TITLE_NUMBER_WORDS =
  "chapter lecture lesson episode module session tutorial section class video part unit week day lec ch ep pt".split(" ");
const titleNumberForms = () => [
  /^[^\p{L}\p{N}]*(\d{1,3})[.-](\d{1,3})(?!\d)/u,
  /^[^\p{L}\p{N}]*(\d{1,4})\s*[.):\]|/–—-]/u,
  ...TITLE_NUMBER_WORDS.map((word) => new RegExp("(?<!\\p{L})" + word + "\\s*[#.:-]?\\s*(\\d{1,4})(?!\\d)", "iu")),
  /#\s?(\d{1,4})(?!\d)/u,
  /^[^\p{L}\p{N}]*(\d{1,4})(?!\d)/u,
  /(?<!\d)(\d{1,4})[^\p{L}\p{N}]*$/u,
];

function titleNumbersOf(vids) {
  let best = null;
  let bestCount = Math.max(1, vids.length / 2);
  if (!titleNumbersOf.forms) titleNumbersOf.forms = titleNumberForms();
  titleNumbersOf.forms.forEach((form) => {
    const numbers = vids.map((v) => {
      const m = form.exec(v.title || "");
      if (!m) return null;
      return m[2] ? Number(m[1]) * 1000 + Number(m[2]) : Number(m[1]);
    });
    const count = new Set(numbers.filter((n) => n !== null)).size;
    if (count > bestCount) {
      best = numbers;
      bestCount = count;
    }
  });
  return best;
}

function byTitleNumber(vids) {
  const numbers = titleNumbersOf(vids);
  if (!numbers) return vids;
  const rows = vids.map((v, i) => ({ v, n: numbers[i] }));
  const numbered = rows.filter((r) => r.n !== null);
  let falling = 0;
  for (let i = 1; i < numbered.length; i++) falling += Math.sign(numbered[i - 1].n - numbered[i].n);
  if (falling > 0) rows.reverse();
  let anchor = -1;
  rows.forEach((r) => {
    if (r.n === null) r.n = anchor;
    else anchor = r.n;
  });
  return rows.sort((a, b) => a.n - b.n).map((r) => r.v);
}

function byOwnOrder(vids, own) {
  if (!Array.isArray(own)) return vids;
  const at = new Map(own.map((id, i) => [id, i]));
  const place = (v) => (at.has(v.id) ? at.get(v.id) : own.length);
  return vids.slice().sort((a, b) => place(a) - place(b));
}

function sortedVideos(rec, sort) {
  const vids = rec && Array.isArray(rec.videos) ? rec.videos : [];
  if (sort === SORT_REVERSED) return vids.slice().reverse();
  if (sort === SORT_NUMBER) return byTitleNumber(vids);
  if (sort === SORT_OWN) return byOwnOrder(vids, rec && rec.own);
  return vids;
}

const lecturesMemo = new WeakMap();

function lecturesOf(pl) {
  const rec = pl && progressCache[pl.id];
  const sort = listSortOf(pl);
  if (!rec || !sort) return sortedVideos(rec, "");
  let memo = lecturesMemo.get(rec);
  if (!memo || memo.sort !== sort) {
    memo = { sort, videos: sortedVideos(rec, sort) };
    lecturesMemo.set(rec, memo);
  }
  return memo.videos;
}

let progressCountedFor = null;
let progressCounts = null;

function topicProgress(topic) {
  if (progressCountedFor !== progressCache) {
    progressCountedFor = progressCache;
    progressCounts = new WeakMap();
  }
  let counts = progressCounts.get(topic);
  if (counts) return counts;
  let total = 0;
  let watched = 0;
  let next = null;
  for (const pl of Array.isArray(topic.playlists) ? topic.playlists : []) {
    const vids = lecturesOf(pl);
    total += vids.length;
    for (const v of vids) {
      if (isLectureComplete(v)) watched += 1;
      else if (!next) next = { videoId: v.id, listId: pl.id };
    }
  }
  const pct = total > 0 ? Math.round((watched / total) * 100) : 0;
  counts = { pct, watched, total, next };
  progressCounts.set(topic, counts);
  return counts;
}

function resumeUrl(next) {
  return (
    "https://www.youtube.com/watch?v=" +
    encodeURIComponent(next.videoId) +
    "&list=" +
    encodeURIComponent(next.listId)
  );
}

function playlistUrl(id) {
  return "https://www.youtube.com/playlist?list=" + encodeURIComponent(id);
}

function playlistProgress(plId) {
  const rec = progressCache[plId];
  const vids = rec && Array.isArray(rec.videos) ? rec.videos : [];
  let watched = 0;
  vids.forEach((v) => {
    if (isLectureComplete(v)) watched += 1;
  });
  return {
    title: (rec && rec.title) || "",
    total: vids.length,
    watched,
  };
}

function nextLectureAcrossTopics() {
  const ctx = (topic, listId, video) => {
    const rec = progressCache[listId];
    return {
      topicId: topic.id,
      topicName: topicDisplayName(topic),
      listId,
      videoId: video ? video.id : null,
      title: (video && video.title) || null,
      listTitle: (rec && rec.title) || "",
    };
  };
  for (let i = 0; i < topicsCache.length; i++) {
    const t = topicsCache[i];
    const pls = Array.isArray(t.playlists) ? t.playlists : [];
    for (let j = 0; j < pls.length; j++) {
      const vids = lecturesOf(pls[j]);
      for (let k = 0; k < vids.length; k++) {
        const v = vids[k];
        if (!isLectureComplete(v) && v.ratio > 0) return ctx(t, pls[j].id, v);
      }
    }
  }
  for (let i = 0; i < topicsCache.length; i++) {
    const t = topicsCache[i];
    const p = topicProgress(t);
    if (p.next) {
      const rec = progressCache[p.next.listId];
      const vids = rec && Array.isArray(rec.videos) ? rec.videos : [];
      const v = vids.find((x) => x.id === p.next.videoId) || {
        id: p.next.videoId,
      };
      return ctx(t, p.next.listId, v);
    }
  }
  return null;
}

function topicDisplayName(t) {
  if (t.name) return t.name;
  const pls = Array.isArray(t.playlists) ? t.playlists : [];
  if (pls.length > 0) {
    const rec = progressCache[pls[0].id];
    if (rec && rec.title) return rec.title;
    return pls[0].id;
  }
  return "Untitled topic";
}

let adoptInProgress = false;
function adoptScrapedTopicNames() {
  if (adoptInProgress) return;
  const adoptable = topicsCache.some((t) => {
    if (t.name || !Array.isArray(t.playlists) || t.playlists.length === 0)
      return false;
    const rec = progressCache[t.playlists[0].id];
    return !!(rec && rec.title);
  });
  if (!adoptable) return;
  adoptInProgress = true;
  mutateTopics(
    (s) => {
      s.topics.forEach((t) => {
        if (t.name) return;
        const pls = Array.isArray(t.playlists) ? t.playlists : [];
        if (pls.length === 0) return;
        const rec = progressCache[pls[0].id];
        if (rec && rec.title) t.name = rec.title;
      });
    },
    () => {
      adoptInProgress = false;
    },
    true
  );
}

function overallSummary() {
  const n = topicsCache.length;
  let total = 0;
  let watched = 0;
  topicsCache.forEach((t) => {
    const p = topicProgress(t);
    total += p.total;
    watched += p.watched;
  });
  const tw = n === 1 ? "topic" : "topics";
  return n + " " + tw + " · " + watched + " of " + total + " lectures";
}

function makeEl(tag, opts) {
  const el = document.createElement(tag);
  if (opts) {
    if (opts.className) el.className = opts.className;
    if (opts.text != null) el.textContent = opts.text;
    if (opts.attrs)
      for (const k in opts.attrs) el.setAttribute(k, opts.attrs[k]);
  }
  return el;
}

function makeGrip(kind) {
  return makeEl("span", {
    className: "ytr-grip",
    text: "⋮⋮",
    attrs: { "data-drag": kind, "aria-hidden": "true" },
  });
}

function makeInputRow(inputClass, placeholder, action, btnLabel) {
  const row = makeEl("div", { className: inputClass + "-row" });
  const input = makeEl("input", {
    className: "ytr-input " + inputClass,
    attrs: { type: "text", placeholder },
  });
  input.dataset.action = action + "-key";
  const btn = makeEl("button", { className: "ytr-btn", text: btnLabel });
  btn.dataset.action = action;
  const err = makeEl("span", { className: "ytr-err" });
  err.dataset.role = "err";
  row.append(input, btn, err);
  return row;
}

function buildModuleMenu(pl, at, count) {
  const menu = makeEl("div", {
    className: "ytr-card-menu ytr-module-menu",
    attrs: { role: "menu" },
  });
  const item = (text, action, attrs) => {
    const b = makeEl("button", {
      className: "ytr-card-menu-item",
      text,
      attrs: Object.assign({ type: "button", role: "menuitem", "data-action": action }, attrs),
    });
    menu.append(b);
  };
  const line = () => menu.append(makeEl("div", { className: "ytr-card-menu-line", attrs: { role: "separator" } }));
  const rec = progressCache[pl.id];
  const vids = sortedVideos(rec, "");
  const now = listSortOf(pl);
  if (vids.length > 1) {
    const sorts = [["", "YouTube order"], [SORT_REVERSED, "Reversed"]];
    if (now === SORT_NUMBER || titleNumbersOf(vids)) sorts.push([SORT_NUMBER, "By number in title"]);
    if (now === SORT_OWN || (rec && Array.isArray(rec.own))) sorts.push([SORT_OWN, "My order"]);
    sorts.forEach(([sort, text]) =>
      item(text, "sort-module", {
        role: "menuitemradio",
        "aria-checked": now === sort ? "true" : "false",
        "data-sort": sort,
      })
    );
    menu.append(
      makeEl("div", { className: "ytr-card-menu-hint", text: "Or drag a lecture by its ⋮⋮ handle." })
    );
    line();
  }
  if (at > 0) item("Move playlist up", "move-module", { "data-step": "-1" });
  if (at >= 0 && at < count - 1) item("Move playlist down", "move-module", { "data-step": "1" });
  item("Remove from topic", "remove-module");
  return menu;
}

function buildCardMenu(wrap) {
  const section = wrap.closest(".ytr-module");
  if (section) {
    const topic = topicsCache.find((t) => t.id === topicIdOf(wrap));
    const pls = topic && Array.isArray(topic.playlists) ? topic.playlists : [];
    const at = pls.findIndex((pl) => pl.id === section.dataset.plId);
    return buildModuleMenu(at < 0 ? { id: section.dataset.plId } : pls[at], at, pls.length);
  }
  const menu = makeEl("div", {
    className: "ytr-card-menu",
    attrs: { role: "menu" },
  });
  const rename = makeEl("button", {
    className: "ytr-card-menu-item",
    text: "Rename",
    attrs: { type: "button", role: "menuitem" },
  });
  rename.dataset.action = "rename-topic";
  const del = makeEl("button", {
    className: "ytr-card-menu-item",
    text: "Delete",
    attrs: { type: "button", role: "menuitem" },
  });
  del.dataset.action = "delete-topic";
  menu.append(rename, del);
  return menu;
}

function closeCardMenus() {
  const root = document.getElementById(LEARNING_ROOT_ID);
  if (!root) return 0;
  const open = root.querySelectorAll(".ytr-card-ovf.is-open");
  open.forEach((w) => {
    w.classList.remove("is-open");
    const m = w.querySelector(".ytr-card-menu");
    if (m) m.remove();
    const btn = w.querySelector(".ytr-card-ovf-btn");
    if (btn) btn.setAttribute("aria-expanded", "false");
  });
  return open.length;
}

function renderTopicCard(topic) {
  const prog = topicProgress(topic);
  const complete = prog.total > 0 && !prog.next;
  const name = topicDisplayName(topic);

  const card = makeEl("div", {
    className: "ytr-card" + (complete ? " is-complete" : ""),
    attrs: { "data-topic-id": topic.id, "data-action": "open-course" },
  });

  const top = makeEl("div", { className: "ytr-card-top" });
  top.append(makeGrip("topic"));
  top.append(
    makeEl("button", {
      className: "ytr-card-name",
      text: name,
      attrs: { type: "button", "data-action": "open-course" },
    })
  );
  const ovf = makeEl("span", { className: "ytr-card-ovf" });
  const ovfBtn = makeEl("button", {
    className: "ytr-card-ovf-btn",
    text: "···",
    attrs: {
      type: "button",
      "aria-label": "Topic actions for " + name,
      "aria-haspopup": "menu",
      "aria-expanded": "false",
    },
  });
  ovfBtn.dataset.action = "card-menu";
  ovf.append(ovfBtn);
  top.append(ovf);
  card.append(top);

  card.append(makeEl("div", { className: "ytr-card-sp" }));

  const bar = makeEl("div", { className: "ytr-bar" });
  const fill = makeEl("i");
  fill.style.width = prog.pct + "%";
  bar.append(fill);
  card.append(bar);

  const saved = topicSavedIds(topic).length;
  let count = "No lectures yet";
  if (prog.total > 0)
    count = prog.watched + " of " + prog.total + " lectures" + (saved > 0 ? " · " + saved + " saved" : "");
  else if (saved > 0) count = saved + (saved === 1 ? " saved video" : " saved videos");
  const stat = makeEl("div", { className: "ytr-card-stat" });
  stat.append(makeEl("span", { className: "ytr-card-count", text: count }));
  if (prog.next) {
    const go = makeEl("a", {
      className: "ytr-card-go",
      text: prog.watched === 0 ? "Start ›" : "Resume ›",
    });
    go.href = resumeUrl(prog.next);
    stat.append(go);
  } else if (complete) {
    stat.append(
      makeEl("span", { className: "ytr-card-go is-done", text: "Completed" })
    );
  }
  card.append(stat);

  return card;
}

function renderAddTile() {
  const tile = makeEl("div", {
    className: "ytr-card ytr-add-tile" + (addTileOpen ? " is-open" : ""),
  });
  if (addTileOpen) {
    tile.append(
      makeInputRow("ytr-add-topic", "Topic name", "add-topic", "Create")
    );
  } else {
    tile.dataset.action = "add-tile";
    tile.setAttribute("role", "button");
    tile.tabIndex = 0;
    tile.append(makeEl("span", { className: "ytr-add-tile-plus", text: "+" }));
    tile.append(makeEl("span", { text: "New topic" }));
  }
  return tile;
}

function renderContinue() {
  const lecture = nextLectureAcrossTopics();
  if (!lecture) return null;

  const row = makeEl("a", { className: "ytr-continue" });
  row.href = resumeUrl({
    videoId: lecture.videoId,
    listId: lecture.listId,
  });

  row.append(
    makeEl("span", {
      className: "ytr-cont-play",
      text: "▷",
      attrs: { "aria-hidden": "true" },
    })
  );

  const main = makeEl("span", { className: "ytr-cont-main" });
  main.append(makeEl("span", { className: "ytr-cont-eyebrow", text: "Continue" }));
  if (lecture.title) {
    main.append(
      makeEl("span", { className: "ytr-cont-title", text: lecture.title })
    );
  }
  const sub = makeEl("span", { className: "ytr-cont-sub" });
  sub.append(makeEl("span", { className: "ytr-user-text", text: lecture.topicName }));
  if (lecture.listTitle) {
    sub.append(" · ");
    sub.append(makeEl("span", { className: "ytr-user-text", text: lecture.listTitle }));
  }
  main.append(sub);
  row.append(main);

  row.append(makeEl("span", { className: "ytr-cont-go", text: "Resume ›" }));
  return row;
}

function renderPeekControls() {
  const wrap = makeEl("div", { className: "ytr-peek-controls" });
  const pill = makeEl("button", {
    className: "ytr-peek-pill" + (peekOn ? " is-on" : ""),
    text: "Show feed",
    attrs: {
      type: "button",
      id: "ytr-peek-pill",
      "aria-pressed": peekOn ? "true" : "false",
      title: "See what YouTube would have shown you",
    },
  });
  pill.dataset.action = "peek-toggle";
  wrap.append(pill);
  if (peekOn) {
    const seg = makeEl("div", {
      className: "ytr-peek-seg",
      attrs: { role: "group", "aria-label": "Feed layout" },
    });
    ["list", "grid"].forEach((v) => {
      const b = makeEl("button", {
        className: "ytr-peek-seg-btn" + (peekView === v ? " is-on" : ""),
        text: v === "list" ? "List" : "Grid",
        attrs: {
          type: "button",
          "aria-pressed": peekView === v ? "true" : "false",
        },
      });
      b.dataset.action = "peek-view";
      b.dataset.view = v;
      seg.append(b);
    });
    wrap.append(seg);
  }
  return wrap;
}

function renderFeedBar() {
  const bar = makeEl("div", { className: "ytr-feed-bar" });
  bar.append(renderPeekControls());
  return bar;
}

let libraryDrawn = [];

function markLibraryDrawn() {
  libraryDrawn = [topicsCache, progressCache, savedCache];
}

function libraryAsDrawn() {
  const [topics, progress, saved] = libraryDrawn;
  if (!topics || saved !== savedCache || !sameJSON(topics, topicsCache)) return false;
  if (progress === progressCache) return true;
  const open = topics.find((t) => t.id === currentTopicId);
  if (!open) return false;
  const look = (rec) => JSON.stringify(rec ? [rec.title, rec.videos, rec.own] : null);
  return (Array.isArray(open.playlists) ? open.playlists : []).every(
    (pl) => progress[pl.id] === progressCache[pl.id] || look(progress[pl.id]) === look(progressCache[pl.id])
  );
}

function refreshLearningHome() {
  if (libraryRenderPending || !libraryAsDrawn()) renderLearningHome();
}

function renderLearningInto(root) {
  root.textContent = "";
  markLibraryDrawn();

  if (currentTopicId) {
    const openTopic = topicsCache.find((t) => t.id === currentTopicId);
    if (openTopic) {
      renderCourseInto(root, openTopic);
      return;
    }
    currentTopicId = null;
  }

  if (topicsCache.length === 0) {
    const empty = makeEl("div", { className: "ytr-empty" });
    empty.append(
      makeEl("div", {
        className: "ytr-empty-glyph",
        text: "▷",
        attrs: { "aria-hidden": "true" },
      })
    );
    empty.append(
      makeEl("div", {
        className: "ytr-empty-title",
        text: "Begin your first course",
      })
    );
    empty.append(
      makeEl("div", {
        className: "ytr-empty-sub",
        text: "Paste a YouTube playlist and LearnTube turns it into a course you can track, resume, and finish.",
      })
    );
    const addrow = makeEl("div", { className: "ytr-empty-add" });
    addrow.append(
      makeInputRow(
        "ytr-add-pl",
        "Paste a YouTube playlist link",
        "create-from-playlist",
        "Add"
      )
    );
    empty.append(addrow);
    root.append(empty);
    if (togglesCache.showFeed !== false) root.append(renderFeedBar());
    return;
  }

  const head = makeEl("div", { className: "ytr-head" });
  head.append(makeEl("h1", { className: "ytr-title", text: "Library" }));
  head.append(makeEl("span", { className: "ytr-stats", text: overallSummary() }));
  root.append(head);

  const cont = renderContinue();
  if (cont) root.append(cont);

  root.append(makeEl("div", { className: "ytr-shelf-label", text: "Topics" }));

  const grid = makeEl("div", { className: "ytr-grid" });
  topicsCache.forEach((t) => grid.append(renderTopicCard(t)));
  grid.append(renderAddTile());
  root.append(grid);

  if (togglesCache.showFeed !== false) root.append(renderFeedBar());
}

function openCourse(topicId) {
  const peeked = peekOn;
  peekOn = false;
  currentTopicId = topicId;
  renderLearningHome();
  if (peeked) setPeek(false);
}

function closeCourse() {
  currentTopicId = null;
  renderLearningHome();
}

function renderLecture(video, listId, opts) {
  const complete = isLectureComplete(video);
  const staticMark = !!(opts && opts.static);
  const row = makeEl("a", {
    className: "ytr-lec" + (complete ? " is-done" : ""),
  });
  row.href = resumeUrl({ videoId: video.id, listId });
  if (opts && opts.movable) {
    row.dataset.lectureId = video.id;
    row.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
    row.append(makeGrip("lecture"));
  }

  let mark;
  if (staticMark) {
    mark = makeEl("span", {
      className: "ytr-lec-mark",
      attrs: { "aria-hidden": "true" },
    });
  } else {
    mark = makeEl("button", {
      className: "ytr-lec-mark",
      attrs: {
        type: "button",
        "aria-pressed": complete ? "true" : "false",
        "aria-label":
          (complete ? "Mark not done: " : "Mark done: ") +
          (video.title || "lecture"),
      },
    });
    mark.dataset.action = "toggle-done";
    mark.dataset.listId = listId;
    mark.dataset.videoId = video.id;
  }
  if (complete) {
    mark.classList.add("is-done");
    mark.textContent = "✓";
  } else if (video.ratio > 0) {
    mark.classList.add("is-partial");
  }
  row.append(mark);

  row.append(makeEl("span", { className: "ytr-lec-title", text: video.title }));

  if (video.duration) {
    row.append(
      makeEl("span", { className: "ytr-lec-dur", text: video.duration })
    );
  }
  return row;
}

function renderModule(pl, movable) {
  const p = playlistProgress(pl.id);
  const section = makeEl("section", {
    className: "ytr-module",
    attrs: { "data-pl-id": pl.id },
  });

  const head = makeEl("div", { className: "ytr-module-head" });
  if (movable) head.append(makeGrip("module"));
  head.append(
    makeEl("div", {
      className: "ytr-module-name",
      text: p.title || pl.id,
    })
  );
  const meta = makeEl("div", { className: "ytr-module-meta" });
  if (p.total > 0) {
    meta.append(
      makeEl("span", {
        className: "ytr-module-count",
        text: p.watched + " of " + p.total + " · ",
      })
    );
  }
  const ovf = makeEl("span", { className: "ytr-card-ovf" });
  const organize = makeEl("button", {
    className: "ytr-card-ovf-btn ytr-module-organize",
    text: "Organize ▾",
    attrs: {
      type: "button",
      "aria-label": "Organize " + (p.title || "this playlist"),
      "aria-haspopup": "menu",
      "aria-expanded": "false",
      "data-action": "card-menu",
      "data-list-id": pl.id,
    },
  });
  ovf.append(organize);
  meta.append(ovf, " · ");
  const openPl = makeEl("a", { className: "ytr-module-open", text: "Open ↗" });
  openPl.href = playlistUrl(pl.id);
  openPl.target = "_blank";
  openPl.rel = "noopener";
  meta.append(openPl);
  head.append(meta);
  section.append(head);

  const titled = lecturesOf(pl).filter((v) => v.title);
  if (titled.length === 0) {
    section.append(
      makeEl("div", {
        className: "ytr-module-empty",
        text: "Open this playlist once to load its lectures.",
      })
    );
  } else {
    const list = makeEl("div", { className: "ytr-lec-list" });
    titled.forEach((v) => list.append(renderLecture(v, pl.id, { movable: titled.length > 1 })));
    section.append(list);
  }
  return section;
}

function watchUrl(videoId) {
  return "https://www.youtube.com/watch?v=" + encodeURIComponent(videoId);
}

function renderSavedVideo(videoId, topicName) {
  const rec = savedRecord(videoId);
  const title = (rec && rec.title) || SAVED_UNTITLED;
  const done = !!(rec && rec.done);
  const row = makeEl("div", {
    className:
      "ytr-lec ytr-saved-row" + (done ? " is-done" : "") + (rec && rec.title ? "" : " is-untitled"),
  });
  const mark = makeEl("button", {
    className: "ytr-lec-mark" + (done ? " is-done" : ""),
    text: done ? "✓" : "",
    attrs: {
      type: "button",
      "aria-pressed": done ? "true" : "false",
      "aria-label": (done ? "Mark not done: " : "Mark done: ") + title,
    },
  });
  mark.dataset.action = "saved-done";
  mark.dataset.videoId = videoId;
  const link = makeEl("a", {
    className: "ytr-lec-title ytr-saved-title",
    text: title,
    attrs: { dir: "auto" },
  });
  link.href = watchUrl(videoId);
  row.append(mark, link);
  if (rec && rec.by)
    row.append(
      makeEl("span", { className: "ytr-saved-by ytr-user-text", text: rec.by, attrs: { dir: "auto" } })
    );
  const remove = makeEl("button", {
    className: "ytr-saved-remove",
    text: "Remove",
    attrs: { type: "button", "aria-label": "Remove " + title + " from " + topicName },
  });
  remove.dataset.action = "saved-remove";
  remove.dataset.videoId = videoId;
  row.append(remove);
  return row;
}

function renderSavedSection(topic) {
  const ids = topicSavedIds(topic).reverse();
  if (ids.length === 0) return null;
  const name = topicDisplayName(topic);
  const done = ids.filter((id) => {
    const rec = savedRecord(id);
    return !!(rec && rec.done);
  }).length;
  const section = makeEl("section", { className: "ytr-module ytr-saved" });
  const head = makeEl("div", { className: "ytr-module-head" });
  head.append(makeEl("div", { className: "ytr-module-name", text: "Saved videos" }));
  const meta = makeEl("div", { className: "ytr-module-meta" });
  meta.append(makeEl("span", { className: "ytr-module-count", text: done + " of " + ids.length }));
  head.append(meta);
  section.append(head);
  const list = makeEl("div", { className: "ytr-lec-list" });
  ids.forEach((id) => list.append(renderSavedVideo(id, name)));
  section.append(list);
  return section;
}

function nextLectureTitle(next) {
  if (!next) return "";
  const rec = progressCache[next.listId];
  const vids = rec && Array.isArray(rec.videos) ? rec.videos : [];
  const v = vids.find((x) => x.id === next.videoId);
  return (v && v.title) || "";
}

function renderCourseHead(topic) {
  const prog = topicProgress(topic);
  const complete = prog.total > 0 && !prog.next;
  const head = makeEl("div", { className: "ytr-course-head" });

  const idblock = makeEl("div", { className: "ytr-course-id" });
  idblock.append(
    makeEl("h1", {
      className: "ytr-course-name",
      text: topicDisplayName(topic),
    })
  );
  idblock.append(
    makeEl("div", {
      className: "ytr-course-count",
      text:
        prog.total > 0
          ? prog.watched + " of " + prog.total + " lectures completed"
          : "No lectures tracked yet",
    })
  );
  const bar = makeEl("div", { className: "ytr-bar ytr-course-bar" });
  const fill = makeEl("i");
  fill.style.width = prog.pct + "%";
  bar.append(fill);
  idblock.append(bar);
  head.append(idblock);

  if (prog.next) {
    const wrap = makeEl("div", { className: "ytr-resume-wrap" });
    const resume = makeEl("a", {
      className: "ytr-resume-btn",
      text: "▷ Resume",
    });
    resume.href = resumeUrl(prog.next);
    wrap.append(resume);
    const hint = nextLectureTitle(prog.next);
    if (hint) {
      wrap.append(makeEl("div", { className: "ytr-resume-hint", text: hint }));
    }
    head.append(wrap);
  } else if (complete) {
    const wrap = makeEl("div", { className: "ytr-resume-wrap" });
    wrap.append(
      makeEl("span", {
        className: "ytr-resume-btn is-disabled",
        text: "Completed",
      })
    );
    head.append(wrap);
  }
  return head;
}

function renderCourseInto(root, topic) {
  const course = makeEl("div", {
    className: "ytr-course",
    attrs: { "data-topic-id": topic.id },
  });

  const backRow = makeEl("div", { className: "ytr-course-back-row" });
  const back = makeEl("button", { className: "ytr-back", text: "‹ Library" });
  back.dataset.action = "close-course";
  backRow.append(back);
  course.append(backRow, renderCourseHead(topic));

  const playlists = Array.isArray(topic.playlists) ? topic.playlists : [];
  if (playlists.length === 0) {
    const empty = makeEl("div", { className: "ytr-course-empty" });
    empty.append(
      makeEl("div", {
        className: "ytr-empty-title",
        text: "No modules yet",
      })
    );
    empty.append(
      makeEl("div", {
        className: "ytr-empty-sub",
        text: "Add a YouTube playlist below — it becomes a module in this course.",
      })
    );
    course.append(empty);
  } else {
    const modules = makeEl("div", { className: "ytr-modules" });
    playlists.forEach((pl) => modules.append(renderModule(pl, playlists.length > 1)));
    course.append(modules);
  }

  const saved = renderSavedSection(topic);
  if (saved) course.append(saved);

  course.append(
    makeInputRow(
      "ytr-add-pl",
      "Paste a YouTube playlist link to add a module",
      "add-playlist",
      "Add"
    )
  );

  root.append(course);
}

function libraryStateSlots(root, openOnly) {
  const slots = new Map();
  root.querySelectorAll("input.ytr-input").forEach((input) => {
    const key = input.dataset.action + "|" + (topicIdOf(input) || "");
    slots.set(key, input.parentElement);
  });
  root
    .querySelectorAll(openOnly ? ".ytr-card-ovf.is-open" : ".ytr-card-ovf")
    .forEach((wrap) => {
      const section = wrap.closest(".ytr-module");
      slots.set("menu|" + topicIdOf(wrap) + "|" + (section ? section.dataset.plId : ""), wrap);
    });
  return slots;
}

function shownCourseId(root) {
  const course = root.querySelector(".ytr-course");
  return course ? course.getAttribute("data-topic-id") : null;
}

function libraryControlKey(el) {
  return [
    el.dataset.action || el.classList[0],
    topicIdOf(el),
    el.dataset.listId,
    el.dataset.videoId,
    el.dataset.view,
    el.dataset.action ? "" : el.getAttribute("href"),
  ].join("|");
}

function findLibraryControl(root, key) {
  const controls = root.querySelectorAll("[data-action], a[href]");
  return (
    [...controls].find(
      (el) => el.tabIndex >= 0 && libraryControlKey(el) === key
    ) || null
  );
}

function libraryFocusSnapshot(root, el) {
  return {
    key: libraryControlKey(el),
    courseId: shownCourseId(root),
    inAddTile: !!el.closest(".ytr-add-tile"),
    organize: el.matches(".ytr-module-organize"),
    keyboard: el.matches(":focus-visible"),
  };
}

function libraryFocusTarget(root, before) {
  if (!before.keyboard) return null;
  const courseId = shownCourseId(root);
  if (courseId === before.courseId) {
    const same = findLibraryControl(root, before.key);
    if (same) return same;
    if (before.organize) return root.querySelector(".ytr-module-organize") || root.querySelector(".ytr-back");
    return before.inAddTile
      ? root.querySelector('[data-action="add-tile"]')
      : null;
  }
  if (courseId) return root.querySelector(".ytr-back");
  const cardButtons = root.querySelectorAll("button.ytr-card-name");
  return (
    [...cardButtons].find((b) => topicIdOf(b) === before.courseId) || null
  );
}

const SAVED_FOCUS_HOLD_MS = 2000;
let savedFocusPending = null;
let savedFocusHold = null;

function holdSavedFocus(root, before) {
  const hold = savedFocusHold;
  if (!hold) return;
  if (Date.now() > hold.until || shownCourseId(root) !== hold.topicId) {
    savedFocusHold = null;
    return;
  }
  const a = document.activeElement;
  if (a && a !== document.body && a.isConnected) return;
  if (!before || before.key !== hold.key) {
    savedFocusHold = null;
    return;
  }
  const target = findLibraryControl(root, hold.key);
  if (target) target.focus({ preventScroll: true });
}

function applySavedFocus(root) {
  const p = savedFocusPending;
  if (!p || !root) return;
  if (shownCourseId(root) !== p.topicId) {
    savedFocusPending = null;
    return;
  }
  let target;
  if (p.want) {
    target = findLibraryControl(root, p.want);
    if (!target) return;
  } else {
    if (findLibraryControl(root, p.gone)) return;
    const removes = root.querySelectorAll('[data-action="saved-remove"]');
    target = removes[p.index] || removes[p.index - 1] || root.querySelector(".ytr-back");
  }
  savedFocusPending = null;
  if (!target) return;
  focusInView(target);
  savedFocusHold = { topicId: p.topicId, key: libraryControlKey(target), until: Date.now() + SAVED_FOCUS_HOLD_MS };
}

const SAVED_RETAP_MS = 500;
const SAVED_RETAP_PX = 6;
const savedRemoving = new Set();
const savedRemoveSpent = new WeakSet();
let savedRemoveTap = null;

function savedRemoveRepeated(key, el, e) {
  if (savedRemoving.has(key) || savedRemoveSpent.has(el)) return true;
  if (!e || !e.detail) return false;
  if (e.detail > 1) return true;
  const tap = savedRemoveTap;
  return (
    !!tap &&
    e.timeStamp - tap.at < SAVED_RETAP_MS &&
    Math.abs(e.clientX - tap.x) <= SAVED_RETAP_PX &&
    Math.abs(e.clientY - tap.y) <= SAVED_RETAP_PX
  );
}

function removeSavedFromCourse(topicId, el, e) {
  const videoId = el.dataset.videoId;
  const root = document.getElementById(LEARNING_ROOT_ID);
  if (!videoId || !root) return;
  const key = libraryControlKey(el);
  if (savedRemoveRepeated(key, el, e)) return;
  savedRemoving.add(key);
  savedRemoveSpent.add(el);
  if (e && e.detail) savedRemoveTap = { x: e.clientX, y: e.clientY, at: e.timeStamp };
  const removes = Array.from(root.querySelectorAll('[data-action="saved-remove"]'));
  savedFocusPending = { topicId, gone: key, index: removes.indexOf(el) };
  removeVideoFromTopic(topicId, videoId, (outcome, res) => {
    savedRemoving.delete(key);
    if (outcome !== "removed" && outcome !== "absent") {
      savedRemoveSpent.delete(el);
      savedFocusPending = null;
      return;
    }
    applySavedFocus(document.getElementById(LEARNING_ROOT_ID));
    if (outcome === "absent" && savedToastUndoable()) return;
    showSavedToast(["Removed from ", { user: res.name }], {
      library: true,
      undo:
        outcome === "removed"
          ? (hadFocus) => undoSavedRemove(topicId, videoId, res, hadFocus ? key : null)
          : null,
    });
  });
}

function undoSavedRemove(topicId, videoId, res, focusKey) {
  if (focusKey) savedFocusPending = { topicId, want: focusKey };
  const opts = { at: res.at, record: res.record, restore: true };
  saveVideoToTopic(topicId, videoId, opts, (outcome, name) => {
    if (outcome !== "saved" && focusKey) savedFocusPending = null;
    applySavedFocus(document.getElementById(LEARNING_ROOT_ID));
    if (outcome === "saved") showSavedToast(["Saved to ", { user: name }], { library: true });
    else if (outcome === "gone") {
      showSavedToast(savedGoneParts(name || res.name, true), { library: true });
      const a = document.activeElement;
      if (focusKey && (!a || a === document.body)) focusVisibleLibraryControl();
    }
  });
}

const LIBRARY_HIDDEN_RENDER_MS = 1000;
let libraryHiddenTimer = 0;

function renderHiddenLibrary() {
  if (libraryHiddenTimer) return;
  libraryHiddenTimer = setTimeout(() => {
    runWhenIdle(() => {
      libraryHiddenTimer = 0;
      renderLearningHome(true);
    });
  }, LIBRARY_HIDDEN_RENDER_MS);
}

let libraryRenderPending = false;
let libraryComposing = null;
function renderLearningHome(evenHidden) {
  const root = document.getElementById(LEARNING_ROOT_ID);
  if (!root) return;
  if (evenHidden !== true && !browseLive(root.closest("ytd-browse"), "/")) {
    libraryRenderPending = true;
    renderHiddenLibrary();
    return;
  }
  if (
    (dragState && root.contains(dragState.el)) ||
    (libraryComposing && root.contains(libraryComposing))
  ) {
    libraryRenderPending = true;
    return;
  }
  libraryRenderPending = false;
  const kept = libraryStateSlots(root, true);
  const active = document.activeElement;
  const refocus = [...kept.values()].some((n) => n.contains(active))
    ? active
    : null;
  const sel =
    refocus && refocus.matches("input")
      ? [refocus.selectionStart, refocus.selectionEnd, refocus.selectionDirection]
      : null;
  const focusBefore = root.contains(active)
    ? libraryFocusSnapshot(root, active)
    : null;
  const focusWasShown = !!focusBefore && inWindow(active);
  const toastFocus = !!savedToast && savedToast.el.contains(active);
  renderLearningKeepingToast(root, kept);
  libraryStateSlots(root, false).forEach((slot, key) => {
    const node = kept.get(key);
    if (node) slot.replaceWith(node);
  });
  if (refocus && root.contains(refocus)) {
    refocus.focus({ preventScroll: true });
    if (sel) refocus.setSelectionRange(sel[0], sel[1], sel[2]);
  } else if (focusBefore) {
    const target = libraryFocusTarget(root, focusBefore);
    if (target && focusWasShown) focusInView(target);
    else if (target) target.focus({ preventScroll: true });
  }
  applySavedFocus(root);
  holdSavedFocus(root, focusBefore);
  placeLibraryToast(root, toastFocus);
}

function topicIdOf(el) {
  const t = el.closest("[data-topic-id]");
  return t ? t.getAttribute("data-topic-id") : null;
}

function rowInput(el) {
  const row = el.closest("div");
  return row ? row.querySelector("input.ytr-input") : null;
}

function showErr(el, msg) {
  const row = el.closest("div");
  const err = row && row.querySelector('[data-role="err"]');
  if (err) err.textContent = msg || "";
}

function handleAction(action, el, e) {
  if (orphaned()) return;
  if (action === "add-topic") {
    const input = rowInput(el);
    const name = input ? input.value.trim() : "";
    if (!name) {
      showErr(el, "Enter a name");
      return;
    }
    if (creatingTopic) return;
    creatingTopic = true;
    addTileOpen = false;
    mutateTopics(
      (s) => {
        s.topics.push({ id: newTopicId(), name, playlists: [] });
      },
      (ok) => {
        creatingTopic = false;
        if (!ok) addTileOpen = true;
        else if (input) input.value = "";
      }
    );
    return;
  }

  if (action === "add-tile") {
    if (addTileOpen) return;
    addTileOpen = true;
    renderLearningHome();
    const root = document.getElementById(LEARNING_ROOT_ID);
    const input = root && root.querySelector(".ytr-add-tile input.ytr-input");
    if (input) input.focus();
    return;
  }

  if (action === "create-from-playlist") {
    const input = rowInput(el);
    const id = parsePlaylistId(input ? input.value : "");
    if (!id) {
      showErr(el, "Couldn't read a playlist id");
      return;
    }
    if (creatingTopic) return;
    creatingTopic = true;
    createTopicWithPlaylist("", id, (ok) => {
      creatingTopic = false;
      if (ok && input) input.value = "";
    });
    showErr(el, "");
    return;
  }

  if (action === "card-menu") {
    const wrap = el.closest(".ytr-card-ovf");
    if (!wrap) return;
    const wasOpen = wrap.classList.contains("is-open");
    closeCardMenus();
    if (!wasOpen) {
      wrap.appendChild(buildCardMenu(wrap));
      wrap.classList.add("is-open");
      el.setAttribute("aria-expanded", "true");
    }
    return;
  }

  if (action === "close-course") {
    closeCourse();
    return;
  }

  if (action === "toggle-done") {
    const listId = el.dataset.listId;
    const videoId = el.dataset.videoId;
    if (!listId || !videoId) return;
    const rec = progressCache[listId];
    const vids = rec && Array.isArray(rec.videos) ? rec.videos : [];
    const v = vids.find((x) => x.id === videoId);
    if (!v) return;
    mutateVideoDone(listId, videoId, !isLectureComplete(v));
    return;
  }

  if (action === "peek-toggle") {
    peekOn = !peekOn && reworkEnabled;
    renderLearningHome();
    setPeek(peekOn);
    decorateHomeWithRetry();
    return;
  }

  if (action === "peek-view") {
    setPeekView(el.dataset.view);
    return;
  }

  const topicId = topicIdOf(el);
  if (!topicId) return;

  if (action === "open-course") {
    openCourse(topicId);
    return;
  }

  if (action === "saved-done") {
    const videoId = el.dataset.videoId;
    const rec = savedRecord(videoId);
    if (videoId) setSavedDone(videoId, !(rec && rec.done));
    return;
  }

  if (action === "saved-remove") {
    removeSavedFromCourse(topicId, el, e);
    return;
  }

  if (action === "sort-module" || action === "move-module" || action === "remove-module") {
    const section = el.closest(".ytr-module");
    const listId = section && section.dataset.plId;
    const opener = el.closest(".ytr-card-ovf").querySelector(".ytr-card-ovf-btn");
    if (!listId) return;
    opener.focus({ preventScroll: true });
    closeCardMenus();
    if (action === "sort-module") setListSort(listId, el.dataset.sort);
    else if (action === "move-module") moveByStep({ kind: "module", topicId }, listId, Number(el.dataset.step));
    else removeModule(topicId, listId);
    return;
  }

  if (action === "add-playlist") {
    const input = rowInput(el);
    const id = parsePlaylistId(input ? input.value : "");
    if (!id) {
      showErr(el, "Couldn't read a playlist id");
      return;
    }
    addPlaylistToTopic(topicId, id, (ok) => {
      if (ok && input) input.value = "";
    });
    showErr(el, "");
    return;
  }

  if (action === "rename-topic") {
    closeCardMenus();
    const current = (topicsCache.find((x) => x.id === topicId) || {}).name || "";
    const next = window.prompt("Rename topic", current);
    if (next == null) return;
    const trimmed = next.trim();
    if (!trimmed) return;
    mutateTopics((s) => {
      const t = s.topics.find((x) => x.id === topicId);
      if (t) t.name = trimmed;
    });
    return;
  }

  if (action === "delete-topic") {
    closeCardMenus();
    mutateTopics((s) => {
      s.topics = s.topics.filter((x) => x.id !== topicId);
    });
    return;
  }
}

function onLearningClick(e) {
  if ((justDragged && e.detail > 0) || e.target.closest(".ytr-grip")) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  if (!e.target.closest(".ytr-card-ovf")) {
    if (closeCardMenus() > 0) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
  }
  const btn = e.target.closest("[data-action]");
  const link = e.target.closest("a[href]");
  if (link && (!btn || btn.contains(link))) {
    followInApp(e, link);
    return;
  }
  if (!btn) return;
  const action = btn.dataset.action;
  if (action && action.indexOf("-key") === -1) {
    e.preventDefault();
    handleAction(action, btn, e);
  }
}

function onLearningKeydown(e) {
  if (e.isComposing || e.keyCode === 229) return;
  const openMenu = e.target.closest(".ytr-card-ovf.is-open");
  if (e.key === "Escape" && openMenu) {
    closeCardMenus();
    const menuBtn = openMenu.querySelector(".ytr-card-ovf-btn");
    if (menuBtn) focusInView(menuBtn);
    return;
  }
  if (e.key === "Escape" && addTileOpen && e.target.closest(".ytr-add-tile")) {
    addTileOpen = false;
    renderLearningHome();
    return;
  }
  if (
    (e.key === "Enter" || e.key === " ") &&
    e.target.matches('[data-action="add-tile"]')
  ) {
    e.preventDefault();
    handleAction("add-tile", e.target);
    return;
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    const lecture = e.target.closest(".ytr-lec[data-lecture-id]");
    if (!lecture) return;
    e.preventDefault();
    if (orphaned()) return;
    moveByStep(sortSpotOf(lecture, "lecture"), lecture.dataset.lectureId, e.key === "ArrowUp" ? -1 : 1);
    return;
  }
  if (e.key !== "Enter") return;
  const input = e.target.closest("input.ytr-input");
  if (!input) return;
  const action = (input.dataset.action || "").replace(/-key$/, "");
  if (action) {
    e.preventDefault();
    handleAction(action, input);
  }
}

function onLearningComposition(e) {
  libraryComposing = e.type === "compositionstart" ? e.target : null;
  if (!libraryComposing && libraryRenderPending)
    setTimeout(renderLearningHome, 0);
}

const SORTABLE = {
  topic: { box: ".ytr-grid", item: ".ytr-card", key: "topicId" },
  module: { box: ".ytr-modules", item: ".ytr-module", key: "plId" },
  lecture: { box: ".ytr-lec-list", item: ".ytr-lec", key: "lectureId" },
};

function sortSpotOf(el, kind) {
  if (kind === "topic") return { kind };
  const topicId = topicIdOf(el);
  return kind === "module" ? { kind, topicId } : { kind, topicId, listId: el.closest(".ytr-module").dataset.plId };
}

function sortBox(spot) {
  const root = document.getElementById(LEARNING_ROOT_ID);
  if (!root || (spot.kind !== "topic" && shownCourseId(root) !== spot.topicId)) return null;
  const { box } = SORTABLE[spot.kind];
  if (spot.kind !== "lecture") return root.querySelector(box);
  const modules = Array.from(root.querySelectorAll(".ytr-modules > .ytr-module"));
  const section = modules.find((el) => el.dataset.plId === spot.listId);
  return section ? section.querySelector(box) : null;
}

function sortItems(spot) {
  const box = sortBox(spot);
  const { key } = SORTABLE[spot.kind];
  return new Map((box ? Array.from(box.children) : []).filter((el) => el.dataset[key]).map((el) => [el.dataset[key], el]));
}

function cachedOrder(spot) {
  if (spot.kind === "topic") return topicsCache.map((t) => t.id);
  const topic = topicsCache.find((t) => t.id === spot.topicId);
  const pls = topic && Array.isArray(topic.playlists) ? topic.playlists : [];
  if (spot.kind === "module") return pls.map((pl) => pl.id);
  return lecturesOf(pls.find((pl) => pl.id === spot.listId))
    .filter((v) => v.title)
    .map((v) => v.id);
}

const SLIDE_MS = 180;
const SLIDE_EASE = "cubic-bezier(0.2, 0, 0, 1)";
const MODULE_SLIDE_PX = 160;
const slides = new Map();

function endSlide(el) {
  const run = slides.get(el);
  if (!run) return;
  slides.delete(el);
  run.cancel();
  el.classList.remove("is-lifted");
}

function endSlides() {
  Array.from(slides.keys()).forEach(endSlide);
}

function slide(el, from, lifted) {
  const run = el.animate([Object.assign({ offset: 0 }, from)], { duration: SLIDE_MS, easing: SLIDE_EASE });
  slides.set(el, run);
  el.classList.toggle("is-lifted", lifted);
  run.onfinish = () => {
    if (slides.get(el) === run) endSlide(el);
  };
}

function slideAround(spot, liftedId, change) {
  const from = new Map();
  sortItems(spot).forEach((el, id) => from.set(id, el.getBoundingClientRect()));
  endSlides();
  change();
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const box = sortBox(spot);
  if (!box) return;
  box.classList.add("is-still");
  const items = sortItems(spot);
  const to = new Map();
  items.forEach((el, id) => to.set(id, el.getBoundingClientRect()));
  box.classList.remove("is-still");
  const shown = (r) => r.bottom > 0 && r.top < window.innerHeight;
  items.forEach((el, id) => {
    const a = from.get(id);
    const b = to.get(id);
    if (!a || !(shown(a) || shown(b))) return;
    let x = a.left - b.left;
    let y = a.top - b.top;
    const lifted = id === liftedId;
    const far = spot.kind === "module" && !lifted && Math.abs(y) > MODULE_SLIDE_PX;
    if (far) y = Math.sign(y) * MODULE_SLIDE_PX;
    if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) x = y = 0;
    if (x || y)
      slide(
        el,
        Object.assign({ transform: "translate(" + x + "px, " + y + "px)" }, far ? { opacity: 0 } : null),
        lifted
      );
    if (spot.kind !== "module" || a.height === b.height) return;
    const list = el.querySelector(".ytr-lec-list");
    if (list) slide(list, { opacity: 0 }, false);
  });
}

let progressInStore = {};
let unsavedMoves = [];
let movesSaving = false;
const MOVES_SAVE_GAP_MS = 100;

function spliceById(arr, movedId, targetId, place) {
  if (!Array.isArray(arr)) return;
  const from = arr.findIndex((x) => x && x.id === movedId);
  if (from < 0) return;
  const [moved] = arr.splice(from, 1);
  const to = arr.findIndex((x) => x && x.id === targetId);
  arr.splice(to < 0 ? from : place === "after" ? to + 1 : to, 0, moved);
}

function withLectureMoved(progress, move) {
  const rec = progress[move.listId];
  const rows = sortedVideos(rec, move.sort).slice();
  if (![move.id, move.targetId].every((id) => rows.some((v) => v.id === id))) return progress;
  spliceById(rows, move.id, move.targetId, move.place);
  return Object.assign({}, progress, {
    [move.listId]: Object.assign({}, rec, { own: rows.map((v) => v.id) }),
  });
}

function moveInTopics(topics, move) {
  if (move.kind === "topic") return spliceById(topics, move.id, move.targetId, move.place);
  if (move.kind === "lecture") return entriesOfList(topics, move.listId).forEach((pl) => (pl.sort = SORT_OWN));
  const topic = topics.find((t) => t && t.id === move.topicId);
  if (topic) spliceById(topic.playlists, move.id, move.targetId, move.place);
}

function withTopicsMoved(topics, moves) {
  if (!moves.length) return topics;
  const copy = JSON.parse(JSON.stringify(topics));
  moves.forEach((move) => moveInTopics(copy, move));
  return copy;
}

function touchesTopics(move) {
  return move.kind !== "lecture" || move.sort !== SORT_OWN;
}

function storedTopics() {
  const moves = unsavedMoves.filter((move) => touchesTopics(move) && !move.inTopics);
  return readableTopics(withTopicsMoved(syncValue(syncRaw, TOPICS_KEY), moves));
}

function storedProgress() {
  return unsavedMoves
    .filter((move) => move.kind === "lecture" && !move.inProgress)
    .reduce(withLectureMoved, progressInStore);
}

function showMove(move) {
  unsavedMoves.push(move);
  if (move.kind === "lecture") progressCache = withLectureMoved(progressCache, move);
  if (touchesTopics(move)) topicsCache = withTopicsMoved(topicsCache, [move]);
  if (libraryRenderPending || !showMoveInPlace(move)) renderLearningHome();
}

function showMoveInPlace(move) {
  const root = document.getElementById(LEARNING_ROOT_ID);
  const items = sortItems(move);
  const el = items.get(move.id);
  const target = items.get(move.targetId);
  if (!el || !target) return false;
  const active = document.activeElement;
  const focused = el.contains(active);
  if (move.place === "before") target.before(el);
  else target.after(el);
  if (Array.from(sortItems(move).keys()).join() !== cachedOrder(move).join()) return false;
  const topic = move.kind !== "topic" && topicsCache.find((t) => t.id === move.topicId);
  const was = root.querySelector(topic ? ".ytr-course-head" : ".ytr-continue");
  const now = topic ? renderCourseHead(topic) : renderContinue();
  if (!was !== !now) return false;
  if (was && !was.isEqualNode(now)) {
    if (was.contains(active) || (savedToast && was.contains(savedToast.el))) return false;
    was.replaceWith(now);
  }
  if (focused) active.focus({ preventScroll: true });
  markLibraryDrawn();
  return true;
}

function saveMoves() {
  if (movesSaving || !unsavedMoves.length) return;
  movesSaving = true;
  const batch = unsavedMoves.slice();
  const lectures = batch.filter((move) => move.kind === "lecture");
  const saveInTopics = (ok) => {
    lectures.forEach((move) => (move.lost = !ok || !move.landed));
    if (!ok && !orphaned()) showSyncNotice(syncFailureText());
    const rest = batch.filter((move) => touchesTopics(move) && !move.lost);
    if (!rest.length) return settleMoves(batch);
    mutateTopics(
      (s) =>
        rest.forEach((move) => {
          moveInTopics(s.topics, move);
          move.inTopics = true;
        }),
      (wrote) => {
        rest.forEach((move) => (move.lost = !wrote));
        settleMoves(batch);
      }
    );
  };
  if (!lectures.length) return saveInTopics(true);
  writeLocal(
    PROGRESS_KEY,
    (progress) => {
      const failed = new Set();
      const next = lectures.reduce((before, move) => {
        const after = failed.has(move.listId) ? before : withLectureMoved(before, move);
        move.landed = after !== before;
        if (!move.landed) failed.add(move.listId);
        move.inProgress = true;
        return after;
      }, progress);
      if (next === progress) return false;
      Object.assign(progress, next);
      return true;
    },
    saveInTopics
  );
}

function settleMoves(batch) {
  const lost = batch.filter((move) => move.lost);
  const undone = new Set(lost.filter((move) => move.kind === "lecture").map((move) => move.listId));
  unsavedMoves = unsavedMoves.filter((move) => !batch.includes(move) && !undone.has(move.listId));
  if (lost.length) {
    const redraw = () => {
      progressCache = storedProgress();
      topicsCache = storedTopics();
      refreshLearningHome();
    };
    if (dragState) redraw();
    else slideAround(lost[0], null, redraw);
  }
  setTimeout(() => {
    movesSaving = false;
    saveMoves();
  }, MOVES_SAVE_GAP_MS);
}

function newMove(spot, id, targetId, place) {
  const move = Object.assign({ id, targetId, place }, spot);
  if (spot.kind === "lecture") {
    const topic = topicsCache.find((t) => t.id === spot.topicId);
    move.sort = listSortOf(topic && entriesOfList([topic], spot.listId)[0]);
  }
  return move;
}

function gripTop(spot, id) {
  const el = sortItems(spot).get(id);
  const grip = el && el.querySelector(".ytr-grip");
  return grip ? grip.getBoundingClientRect().top : null;
}

function holdGripAt(spot, id, top) {
  const now = gripTop(spot, id);
  if (now !== null && top !== null) window.scrollBy({ top: now - top, behavior: "instant" });
}

function moveByStep(spot, id, step) {
  const order = cachedOrder(spot);
  const target = order[order.indexOf(id) + step];
  if (dragState || !target || !order.includes(id)) return;
  closeCardMenus();
  slideAround(spot, id, () => {
    const top = spot.kind === "module" ? gripTop(spot, id) : null;
    showMove(newMove(spot, id, target, step < 0 ? "before" : "after"));
    if (spot.kind === "module") return holdGripAt(spot, id, top);
    const el = sortItems(spot).get(id);
    if (el && el.contains(document.activeElement)) focusInView(document.activeElement);
  });
  saveMoves();
}

const DRAG_START_PX = 4;
const DRAG_EDGE_PX = 72;
const DRAG_SCROLL_PX_S = 1800;
const DRAG_SHIELD_ID = "ytr-drag-shield";

function onGripDefault(e) {
  if (dragState) e.preventDefault();
}

function onGripPress(e) {
  if (dragState) return;
  justDragged = false;
  const grip = e.target.closest(".ytr-grip");
  if (!grip || !e.isPrimary || e.button !== 0 || e.ctrlKey || orphaned()) return;
  const kind = grip.dataset.drag;
  const el = grip.closest(SORTABLE[kind].item);
  const drag = {
    el,
    grip,
    id: el.dataset[SORTABLE[kind].key],
    spot: sortSpotOf(el, kind),
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    x: e.clientX,
    y: e.clientY,
    lifted: false,
    frame: 0,
    ends: new AbortController(),
  };
  try {
    grip.setPointerCapture(e.pointerId);
  } catch (_) {
    return;
  }
  dragState = drag;
  const on = (type, fn) => window.addEventListener(type, fn, { capture: true, signal: drag.ends.signal });
  const mine = (fn) => (ev) => {
    if (ev.pointerId === drag.pointerId) fn(ev);
  };
  on("pointermove", mine((ev) => onDragMove(drag, ev)));
  on("pointerup", mine((ev) => onDragRelease(drag, ev)));
  on("pointercancel", mine(() => endDrag(drag, true)));
  on("lostpointercapture", mine(() => endDrag(drag, false)));
  on("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    endDrag(drag, false);
  });
  on("scroll", () => queueDragFrame(drag));
  on("blur", (ev) => {
    if (ev.target === window) endDrag(drag, false);
  });
  on("resize", () => endDrag(drag, false));
  on("yt-navigate-start", () => endDrag(drag, false));
}

function onDragMove(drag, e) {
  drag.x = e.clientX;
  drag.y = e.clientY;
  if (!drag.lifted) {
    if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < DRAG_START_PX) return;
    if (!drag.el.isConnected || orphaned()) return endDrag(drag, false);
    liftDragged(drag);
  }
  queueDragFrame(drag);
}

function onDragRelease(drag, e) {
  drag.x = e.clientX;
  drag.y = e.clientY;
  if (!drag.lifted) return endDrag(drag, true);
  if (!drag.el.isConnected || orphaned()) return endDrag(drag, true);
  placeDragged(drag);
  const { from, at, ids } = drag;
  endDrag(drag, true, at === from ? null : newMove(drag.spot, drag.id, ids[at], at < from ? "before" : "after"));
}

function liftDragged(drag) {
  const { spot, el } = drag;
  closeCardMenus();
  endSlides();
  document.getElementById(LEARNING_ROOT_ID).classList.remove("ytr-animate");
  drag.lifted = true;
  drag.box = sortBox(spot);
  const items = sortItems(spot);
  drag.ids = Array.from(items.keys());
  drag.els = Array.from(items.values());
  drag.from = drag.at = drag.els.indexOf(el);
  drag.roomTop = mastheadBottom();
  drag.roomBottom = window.innerHeight;
  const measure = () => {
    drag.scrollX = window.scrollX;
    drag.scrollY = window.scrollY;
    drag.slots = drag.els.map((item) => {
      const r = item.getBoundingClientRect();
      return { x: r.left + drag.scrollX, y: r.top + drag.scrollY, w: r.width, h: r.height };
    });
  };
  if (spot.kind === "module")
    slideAround(spot, null, () => {
      const top = gripTop(spot, drag.id);
      drag.box.style.minHeight = drag.box.offsetHeight + "px";
      drag.box.classList.add("is-sorting");
      drag.box.style.paddingTop = Math.max(0, top - gripTop(spot, drag.id)) + "px";
      measure();
      drag.gripY = gripTop(spot, drag.id) + drag.scrollY - drag.slots[drag.from].y;
    });
  else {
    drag.box.classList.add("is-sorting", "is-still");
    measure();
    drag.box.classList.remove("is-still");
  }
  const [a, b] = drag.slots;
  drag.step = drag.slots[drag.from].h + (b ? b.y - a.y - a.h : 0);
  endSlide(el);
  el.classList.add("is-lifted");
  document.body.append(makeEl("div", { attrs: { id: DRAG_SHIELD_ID } }));
}

function queueDragFrame(drag) {
  if (drag.lifted && !drag.frame) drag.frame = requestAnimationFrame((now) => onDragFrame(drag, now));
}

function onDragFrame(drag, now) {
  drag.frame = 0;
  if (!drag.el.isConnected || orphaned()) return endDrag(drag, false);
  const scrolling = scrollWhileDragging(drag, now);
  placeDragged(drag);
  if (scrolling) queueDragFrame(drag);
}

function scrollWhileDragging(drag, now) {
  const first = drag.slots[0];
  const last = drag.slots[drag.slots.length - 1];
  const above = drag.y < drag.startY ? (drag.roomTop + DRAG_EDGE_PX - drag.y) / DRAG_EDGE_PX : 0;
  const below = drag.y > drag.startY ? (drag.y - drag.roomBottom + DRAG_EDGE_PX) / DRAG_EDGE_PX : 0;
  const pull = Math.min(1, Math.max(above, below));
  const seen = window.scrollY;
  const left =
    above > below
      ? seen + drag.roomTop - (first.y - DRAG_EDGE_PX)
      : last.y + last.h + DRAG_EDGE_PX - (seen + drag.roomBottom);
  if (pull <= 0 || left < 1) {
    drag.scrolledAt = 0;
    return false;
  }
  const elapsed = drag.scrolledAt ? Math.min(50, now - drag.scrolledAt) : 16;
  drag.scrolledAt = now;
  const due = (drag.scrollDue || 0) + (pull * pull * DRAG_SCROLL_PX_S * elapsed) / 1000;
  const whole = Math.min(Math.floor(due), left);
  drag.scrollDue = due - Math.floor(due);
  if (whole >= 1) {
    window.scrollBy({ top: above > below ? -whole : whole, behavior: "instant" });
    if (window.scrollY === seen) return false;
  }
  return true;
}

function dragSlot(drag, at) {
  const slot = drag.slots[at];
  if (drag.spot.kind === "topic" || at <= drag.from) return slot;
  return { x: slot.x, y: slot.y + slot.h - drag.slots[drag.from].h };
}

function placeDragged(drag) {
  const { slots, from, spot } = drag;
  const grid = spot.kind === "topic";
  const home = slots[from];
  const scrollY = window.scrollY;
  const x = grid ? drag.x - drag.startX + window.scrollX - drag.scrollX : 0;
  const end = dragSlot(drag, slots.length - 1).y;
  const y = Math.min(
    end + home.h / 2,
    Math.max(slots[0].y - home.h / 2, home.y + drag.y - drag.startY + scrollY - drag.scrollY)
  );
  drag.el.style.transform = "translate(" + x + "px, " + (y - home.y) + "px)";
  let at = from;
  let best = Infinity;
  slots.forEach((_, i) => {
    const slot = dragSlot(drag, i);
    const away = Math.round(Math.abs(y - slot.y)) * 1e4 + Math.abs(home.x + x - slot.x);
    if (away < best) {
      best = away;
      at = i;
    }
  });
  if (at === drag.at) return;
  const low = Math.min(from, at, drag.at);
  const high = Math.max(from, at, drag.at);
  for (let i = low; i <= high; i++) {
    if (i === from) continue;
    const shift = i > from && i <= at ? -1 : i < from && i >= at ? 1 : 0;
    const to = grid ? slots[i + shift] : { x: slots[i].x, y: slots[i].y + shift * drag.step };
    const style = drag.els[i].style;
    const near = Math.abs(slots[i].y - scrollY - drag.roomBottom / 2) < drag.roomBottom;
    style.transition = near ? "" : "none";
    style.transform = shift ? "translate(" + (to.x - slots[i].x) + "px, " + (to.y - slots[i].y) + "px)" : "";
  }
  drag.at = at;
}

function endDrag(drag, released, move) {
  if (dragState !== drag) return;
  dragState = null;
  drag.ends.abort();
  cancelAnimationFrame(drag.frame);
  if (drag.grip.hasPointerCapture(drag.pointerId)) drag.grip.releasePointerCapture(drag.pointerId);
  justDragged = true;
  const over = () => setTimeout(() => (justDragged = false), 0);
  if (released) over();
  else window.addEventListener("pointerup", over, { capture: true, once: true });
  if (!drag.lifted) {
    if (libraryRenderPending) renderLearningHome();
    return;
  }
  document.getElementById(DRAG_SHIELD_ID).remove();
  const { spot, id, box, els } = drag;
  const top = dragSlot(drag, move ? drag.at : drag.from).y - window.scrollY + drag.gripY;
  slideAround(spot, id, () => {
    box.classList.remove("is-sorting");
    box.style.minHeight = box.style.paddingTop = "";
    els.forEach((el) => (el.style.transform = el.style.transition = ""));
    drag.el.classList.remove("is-lifted");
    if (move) showMove(move);
    else if (libraryRenderPending) renderLearningHome();
    if (spot.kind === "module") holdGripAt(spot, id, top);
  });
  if (move) saveMoves();
}

function setListSort(listId, sort) {
  mutateTopics((s) => {
    entriesOfList(s.topics, listId).forEach((pl) => {
      if (LIST_SORTS.includes(sort)) pl.sort = sort;
      else delete pl.sort;
    });
  });
}

function removeModule(topicId, listId) {
  const record = progressCache[listId];
  const title = (record && record.title) || "Playlist";
  let gone = null;
  let at = -1;
  mutateTopics(
    (s) => {
      const t = s.topics.find((x) => x.id === topicId);
      const pls = t && Array.isArray(t.playlists) ? t.playlists : [];
      at = pls.findIndex((pl) => pl.id === listId);
      gone = at < 0 ? null : pls.splice(at, 1)[0];
    },
    (wrote) => {
      if (!wrote || !gone) return;
      showSavedToast(["Removed ", { user: title }], {
        library: true,
        undo: () => restoreModule(topicId, gone, at, record),
      });
    }
  );
}

function restoreModule(topicId, pl, at, record) {
  writeLocal(
    PROGRESS_KEY,
    (progress) => {
      if (!record || progress[pl.id]) return false;
      progress[pl.id] = record;
      return true;
    },
    () => {
      let back = false;
      mutateTopics(
        (s) => {
          const t = s.topics.find((x) => x.id === topicId);
          back = !!t;
          if (!t) return;
          t.playlists = Array.isArray(t.playlists) ? t.playlists : [];
          if (t.playlists.some((x) => x.id === pl.id)) return;
          t.playlists.splice(at, 0, entriesOfList(s.topics, pl.id).length ? listEntry(s.topics, pl.id) : pl);
        },
        (wrote) => {
          if (wrote && !back)
            showSavedToast(["That topic no longer exists, so the playlist wasn't put back."], { library: true });
        }
      );
    }
  );
}

function browseOf(subtype) {
  const manager = document.getElementById("page-manager");
  const selector = `ytd-browse[page-subtype="${subtype}"]`;
  if (!manager || manager.localName !== "ytd-page-manager" || !manager.firstElementChild)
    return document.querySelector(selector);
  for (const page of manager.children)
    if (page.localName === "ytd-browse" && page.matches(selector)) return page;
  return null;
}

function homeBrowse() {
  return browseOf("home");
}

function browseLive(browse, path) {
  return (
    !!browse &&
    (location.pathname === path || !browse.hasAttribute("hidden"))
  );
}

function learningMountTarget(browse) {
  return (
    browse.querySelector("#primary") ||
    browse.querySelector("#contents") ||
    browse
  );
}

function removeLearningHome() {
  if (dragState) endDrag(dragState, false);
  const existing = document.getElementById(LEARNING_ROOT_ID);
  if (existing) existing.remove();
  currentTopicId = null;
  addTileOpen = false;
  if (peekOn) setPeek(false);
}

function mountLearningHome() {
  const browse = homeBrowse();
  if (!reworkEnabled || !browse || togglesCache.replaceHome === false) {
    removeLearningHome();
    return;
  }
  const hinted = takeOpenCourseHint();
  if (hinted && peekOn) setPeek(false);
  const existing = document.getElementById(LEARNING_ROOT_ID);
  const target = learningMountTarget(browse);
  if (existing && existing.parentElement === target) {
    if (hinted) currentTopicId = hinted;
    if (hinted || libraryRenderPending) renderLearningHome();
    return;
  }
  if (existing) {
    if (dragState) endDrag(dragState, false);
    existing.remove();
    currentTopicId = null;
    addTileOpen = false;
  }
  if (hinted) currentTopicId = hinted;

  const root = document.createElement("div");
  root.id = LEARNING_ROOT_ID;
  root.addEventListener("click", onLearningClick);
  root.addEventListener("keydown", onLearningKeydown);
  root.addEventListener("compositionstart", onLearningComposition);
  root.addEventListener("compositionend", onLearningComposition);
  root.addEventListener("pointerdown", onGripPress);
  ["mousedown", "dragstart", "contextmenu"].forEach((type) => root.addEventListener(type, onGripDefault));
  renderLearningInto(root);
  target.prepend(root);

  root.classList.add("ytr-animate");
  setTimeout(() => root.classList.remove("ytr-animate"), 1100);
}

const mountLearningHomeWithRetry = makeBoundedRetry(
  () => {
    mountLearningHome();
    return (
      togglesCache.replaceHome === false ||
      !!document.getElementById(LEARNING_ROOT_ID)
    );
  },
  150,
  3000
);

window.addEventListener("popstate", mountLearningHome);
window.addEventListener("yt-navigate-finish", mountLearningHome);

function subsBrowse() {
  return browseOf("subscriptions");
}

const SUBS_PATH = "/feed/subscriptions";
const SUBS_ROW_TAGS = "ytd-rich-item-renderer, yt-lockup-view-model";
const SUBS_AD_SLOTS = "ytd-ad-slot-renderer, ad-slot-view-model";
const SUBS_SHORTS_LOCKUP = "ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2";
const subsFeed = makeFeedWatch(SUBS_ROW_TAGS, subsObservable, decorateSubscriptions);
let subsDrawnFor = [];

const SUBS_ROWS_AT_ONCE = 24;
let subsRowsShown = 0;
let subsRowsLeft = false;
let subsRowsReached = new WeakSet();
const subsRowsNearby = new IntersectionObserver(
  (entries) => {
    const near = entries.filter((entry) => entry.isIntersecting).map((entry) => entry.target);
    if (!near.length) return;
    for (const top of near) {
      subsRowsNearby.unobserve(top);
      subsRowsReached.add(top);
      subsFeed.again(top);
    }
    decorateSubscriptions();
    if (subsFeed.waiting()) decorateSubscriptionsWithRetry();
  },
  { rootMargin: "150% 0px" }
);

function forgetSubsRowsLeft() {
  subsRowsNearby.disconnect();
  subsRowsReached = new WeakSet();
  subsRowsShown = 0;
  subsRowsLeft = false;
}

function subsRowCanWait(top) {
  if (vipFilterOn || subsRowsShown < SUBS_ROWS_AT_ONCE || subsRowsReached.has(top)) return false;
  subsRowsNearby.observe(top);
  subsRowsLeft = true;
  return true;
}

function subsObservable() {
  return reworkEnabled && !onSearchRoute() && browseLive(subsBrowse(), SUBS_PATH);
}

function decorateSubscriptions() {
  if (!localAnswered) return true;
  const browse = reworkEnabled ? subsBrowse() : null;
  if (!browse) subsFeed.watch(null);
  if (!browseLive(browse, SUBS_PATH)) return true;
  if (subsFeed.watch(browse)) {
    forgetSubsRowsLeft();
    browse.addEventListener("click", onSubsClick, true);
    browse.addEventListener("mousedown", onSubsMouseDown, true);
  }
  if (subsDrawnFor[0] !== readCache || subsDrawnFor[1] !== archivedCache || subsDrawnFor[2] !== starsCache)
    refreshSubsRows(browse);
  let done = true;
  const tops = subsFeed.take(vipFilterOn && subsRowsLeft);
  if (vipFilterOn && subsRowsLeft) {
    subsRowsLeft = false;
    subsRowsNearby.disconnect();
  }
  if (tops.length) {
    const ads = new Set();
    for (const ad of browse.querySelectorAll(SUBS_AD_SLOTS)) ads.add(topRow(ad, SUBS_ROW_TAGS));
    const anyAd = ads.size > 0;
    for (const top of tops) {
      if (!browse.contains(top) || subsRowCanWait(top)) continue;
      if (dressSubsTop(top, anyAd && (ads.has(top) || !!top.closest(SUBS_AD_SLOTS)))) done = false;
      if (subsRowsReached.has(top) || !top.hasAttribute("data-ytr-vid")) continue;
      subsRowsReached.add(top);
      if (!top.hasAttribute("data-ytr-archived")) subsRowsShown++;
    }
  }
  if (!document.getElementById(SUBS_HEADER_ID)) {
    mountSubsHeader(browse);
    done = false;
  }
  refreshSubsSaved(browse);
  if (vipFilterOn) syncVipLoad(browse);
  keepInboxToast(browse);
  subsFeed.settle();
  return done && !subsFeed.waiting();
}

function dressSubsTop(top, hasAd) {
  const inner = top.querySelectorAll(SUBS_ROW_TAGS);
  if (!hasAd && inner.length === 1 && holdsOnly(top, inner[0])) return dressSubsRow(inner[0], top, top);
  let changed = false;
  for (const row of [top, ...inner])
    if (hasAd && subsRowIsAd(row) ? clearSubsAd(row) : dressSubsRow(row, top, null)) changed = true;
  return changed;
}

function holdsOnly(top, row) {
  let up = row.parentElement;
  while (up !== top && up.childElementCount === 1) up = up.parentElement;
  return up.childElementCount === 1;
}

function subsRowIsAd(row) {
  return !!(row.localName === HOME_ROW_TAG ? row.querySelector(SUBS_AD_SLOTS) : row.closest(SUBS_AD_SLOTS));
}

function clearSubsAd(row) {
  const vid = row.getAttribute("data-ytr-vid");
  const chan = row.getAttribute("data-ytr-chan");
  if (!vid && !chan) return false;
  if ((!vid || vid === subsRowVideoId(row)) && (!chan || chan === subsRowChannelKey(row))) return false;
  stampSubsRow(row, null, null, subsMarksOf(null, null));
  removeRowControls(row, ".ytr-stars, .ytr-ovf");
  return true;
}

function dressSubsRow(row, top, shell) {
  const vid = subsRowVideoId(row);
  const links = row.querySelectorAll(CHANNEL_LINKS);
  const chan = channelKeyOf(row, links);
  const marks = subsMarksOf(vid, chan);
  let changed = stampSubsRow(row, vid, chan, marks);
  if (shell && stampSubsRow(shell, vid, chan, marks)) changed = true;
  const byline = subsRowByline(row);
  let waiting = (!vid || !byline) && !row.querySelector(SUBS_SHORTS_LOCKUP);
  if (byline) {
    const name = channelNameIn(links);
    const el = bylineTitleElement(byline);
    const title = bylineTitle(el);
    const fresh = [];
    let stars = null;
    let ovf = null;
    for (const child of byline.children)
      if (child.classList.contains("ytr-stars")) stars ||= child;
      else if (child.classList.contains("ytr-ovf")) ovf ||= child;
    if (stars && chan) drawSubsStars(stars, chan, name);
    else if (chan) fresh.push(buildStarControl(chan, name));
    if (!ovf) fresh.push(buildOverflowControl(shell ? marks.saved : inSavedRow(byline), title));
    else if (ovf.firstElementChild && (shell || byline.closest(SUBS_ROW_TAGS) === row))
      titleOvfButton(ovf.firstElementChild, title, inSavedRow(byline));
    if (fresh.length) {
      byline.append(...fresh);
      changed = true;
    }
    if ((el && !title) || (chan ? !name : !subsBylineHydrated(byline))) waiting = true;
  }
  if (waiting) subsFeed.again(top);
  return changed;
}

function subsMarksOf(vid, chan) {
  return {
    read: !!readCache[vid],
    archived: !!archivedCache[vid],
    star: chan && starsCache[chan] ? String(starsCache[chan]) : null,
    saved: !!vid && savedIndex().has(vid),
  };
}

function stampNewSubsRow(row, vid, chan, marks) {
  if (vid) row.setAttribute("data-ytr-vid", vid);
  if (chan) row.setAttribute("data-ytr-chan", chan);
  if (marks.read) row.setAttribute("data-ytr-read", "1");
  if (marks.archived) row.setAttribute("data-ytr-archived", "1");
  if (marks.star) row.setAttribute("data-ytr-star", marks.star);
  if (marks.saved) applySavedState(row, vid);
  return !!(vid || chan);
}

function stampSubsRow(row, vid, chan, marks) {
  const wasVid = row.getAttribute("data-ytr-vid");
  const wasChan = row.getAttribute("data-ytr-chan");
  if (!wasVid && !wasChan) return stampNewSubsRow(row, vid, chan, marks);
  if (!vid && wasVid) row.removeAttribute("data-ytr-vid");
  else if (vid !== wasVid) row.setAttribute("data-ytr-vid", vid);
  if (!chan && wasChan) row.removeAttribute("data-ytr-chan");
  else if (chan !== wasChan) row.setAttribute("data-ytr-chan", chan);
  markSubsRow(row, marks);
  if (marks.saved || row.hasAttribute(SAVED_ROW_ATTR)) applySavedState(row, vid);
  if (vid === wasVid && chan === wasChan) return false;
  if ((wasVid && vid !== wasVid) || (wasChan && chan !== wasChan)) closeOverflowMenuIn(row);
  if (wasChan && !chan) removeRowControls(row, ".ytr-stars");
  return true;
}

function markRow(row, name, value) {
  if (value) {
    if (row.getAttribute(name) !== value) row.setAttribute(name, value);
  } else row.removeAttribute(name);
}

function markSubsRow(row, marks) {
  if (marks.read !== row.hasAttribute("data-ytr-read")) markRow(row, "data-ytr-read", marks.read && "1");
  if (marks.archived !== row.hasAttribute("data-ytr-archived"))
    markRow(row, "data-ytr-archived", marks.archived && "1");
  if (marks.star !== row.getAttribute("data-ytr-star")) markRow(row, "data-ytr-star", marks.star);
}

function refreshSubsRows(browse) {
  browse = browse || subsBrowse();
  if (!browseLive(browse, SUBS_PATH)) return;
  subsDrawnFor = [readCache, archivedCache, starsCache];
  for (const row of browse.querySelectorAll("[data-ytr-vid], [data-ytr-chan]")) {
    const star = row.getAttribute("data-ytr-star");
    const chan = row.getAttribute("data-ytr-chan");
    markSubsRow(row, subsMarksOf(row.getAttribute("data-ytr-vid"), chan));
    if (star === row.getAttribute("data-ytr-star")) continue;
    const stars = row.querySelector(".ytr-stars");
    if (stars) drawSubsStars(stars, chan, subsRowChannelName(row));
  }
  keepInboxToast(browse);
}

function restampSubsRowsAt(node) {
  const stamps = () =>
    enclosingRows(node, SUBS_ROW_TAGS)
      .map((row) => row.getAttribute("data-ytr-vid") + " " + row.getAttribute("data-ytr-chan"))
      .join();
  const was = stamps();
  const top = topRow(node, SUBS_ROW_TAGS);
  if (top) dressSubsTop(top, !!(top.closest(SUBS_AD_SLOTS) || top.querySelector(SUBS_AD_SLOTS)));
  return stamps() !== was;
}

function removeRowControls(row, selector) {
  for (const control of row.querySelectorAll(selector)) {
    const hadFocus = control.contains(document.activeElement);
    control.remove();
    const btn = hadFocus && row.querySelector(".ytr-ovf-btn");
    if (btn) btn.focus({ preventScroll: true });
  }
}

function subsBylineHydrated(byline) {
  for (const n of byline.childNodes) {
    if (n.matches && n.matches(".ytr-stars, .ytr-ovf")) continue;
    if (n.textContent.trim()) return true;
  }
  return false;
}

const decorateSubscriptionsWithRetry = makeBoundedRetry(
  () => {
    const browse = onSearchRoute() ? null : subsBrowse();
    if (browseLive(browse, SUBS_PATH)) return decorateSubscriptions() ? "idle" : false;
    subsRowsShown = 0;
    stopVipLoad();
    dropArchiveToast();
    if (onSearchRoute()) return true;
    closeOverflowMenus();
    if (!browse) {
      subsFeed.watch(null);
      if (document.getElementById(SUBS_HEADER_ID) || vipFilterOn) {
        removeSubsHeader();
        setVipFilter(false);
      }
    }
    return true;
  },
  300,
  4000,
  3
);

window.addEventListener("popstate", decorateSubscriptionsWithRetry);
window.addEventListener("yt-navigate-finish", decorateSubscriptionsWithRetry);

const FEED_CHANGES = { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] };

function makeFeedWatch(rowTags, observable, pass) {
  const changed = new Set();
  let browse = null;
  let timer = 0;
  const topRows = `:is(${rowTags}):not(:is(${rowTags}) *)`;
  const addRows = (node) => {
    if (node.localName === HOME_ROW_TAG) changed.add(node);
    else if (node.nodeType === 1 && node.matches(rowTags)) changed.add(node);
    else if (node.firstElementChild)
      for (const row of node.querySelectorAll(topRows)) changed.add(row);
  };
  const note = (records) => {
    let target = null;
    let top = null;
    for (const record of records) {
      if (top && top.contains(record.target)) continue;
      if (record.type === "childList" && !record.removedNodes.length && allOwnControls(record.addedNodes)) continue;
      if (record.target !== target) {
        target = record.target;
        top = topRow(target, rowTags);
        if (top) changed.add(top);
      }
      if (!top) record.addedNodes.forEach(addRows);
    }
  };
  const run = () => {
    timer = 0;
    pass();
  };
  const observer = new MutationObserver((records) => {
    note(records);
    if (!timer && observable()) timer = setTimeout(run, 150);
  });
  return {
    watch(next) {
      if (next === browse) return false;
      observer.disconnect();
      changed.clear();
      browse = next;
      if (!browse) return false;
      observer.observe(browse, FEED_CHANGES);
      addRows(browse);
      return true;
    },
    take(all) {
      note(observer.takeRecords());
      if (all) addRows(browse);
      const rows = [...changed];
      changed.clear();
      return rows;
    },
    again: (row) => changed.add(row),
    waiting: () => changed.size > 0,
    settle: () => observer.takeRecords(),
  };
}

function makeDecorateObserver(getContainer, decorate, shouldObserve) {
  let timer = null;
  const observeNow = () => {
    const c = getContainer();
    if (c && shouldObserve()) observer.observe(c, { childList: true, subtree: true });
  };
  const run = () => {
    timer = null;
    observer.disconnect();
    decorate();
    observeNow();
  };
  const observer = new MutationObserver(() => {
    if (!timer) timer = setTimeout(run, 150);
  });
  return {
    connect: observeNow,
    disconnect() {
      clearTimeout(timer);
      timer = null;
      observer.disconnect();
    },
  };
}

const OWN_ROW_CONTROLS = ".ytr-stars, .ytr-star, .ytr-ovf, .ytr-ovf-menu";
const HOME_ROW_TAG = "ytd-rich-item-renderer";

function allOwnControls(nodes) {
  for (let i = 0; i < nodes.length; i++)
    if (nodes[i].nodeType !== 1 || !nodes[i].matches(OWN_ROW_CONTROLS)) return false;
  return true;
}

function outerRow(row, selector) {
  if (row.localName === HOME_ROW_TAG || !row.parentElement) return null;
  return row.parentElement.closest(selector);
}

function topRow(node, selector) {
  let top = node.closest(selector);
  for (let up = top; up; up = outerRow(up, selector)) top = up;
  return top;
}

function enclosingRows(node, selector) {
  const rows = [];
  for (let row = node.closest(selector); row; row = outerRow(row, selector)) rows.push(row);
  return rows;
}

const BLOCKED_LOCKUP = "yt-lockup-view-model[data-ytr-blocked]";
function setPeek(on) {
  peekOn = !!on && reworkEnabled;
  document.documentElement.toggleAttribute("data-ytr-peek", peekOn);
  const pill = document.getElementById("ytr-peek-pill");
  if (pill) pill.setAttribute("aria-pressed", peekOn ? "true" : "false");
}

function markPeekViewButtons() {
  const root = document.getElementById(LEARNING_ROOT_ID);
  if (!root) return;
  root.querySelectorAll('[data-action="peek-view"]').forEach((b) => {
    const on = b.dataset.view === peekView;
    b.classList.toggle("is-on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function mutatePeekView(view, done) {
  writeSync(
    SETTINGS_KEY,
    (s) => {
      s.peekView = view === "list" ? "list" : "grid";
    },
    done
  );
}

function setPeekView(view) {
  const next = view === "list" ? "list" : "grid";
  if (next === peekView) return;
  showPeekView(next);
  mutatePeekView(next, (ok) => {
    if (!ok) showPeekView(syncSettingsOf(syncRaw).peekView === "list" ? "list" : "grid");
  });
}

function showPeekView(view) {
  peekView = view;
  renderLearningHome();
  if (reworkEnabled) document.documentElement.setAttribute("data-ytr-peek-view", peekView);
  if (peekOn) decorateHomeWithRetry();
}

const homeFeed = makeFeedWatch(HOME_ROW_TAG, homeFeedShown, decorateHome);
let homeDrawnFor = [];

function homeFeedShown() {
  return (
    reworkEnabled &&
    !onSearchRoute() &&
    browseLive(homeBrowse(), "/") &&
    (peekOn || togglesCache.replaceHome === false)
  );
}

function decorateHome() {
  if (!homeFeedShown()) {
    if (!reworkEnabled || (!peekOn && togglesCache.replaceHome !== false)) homeFeed.watch(null);
    return true;
  }
  const browse = homeBrowse();
  const forms = blockedNameForms();
  const listView = peekOn && peekView === "list";
  const inputs = [forms, peekOn, listView && readCache];
  if (homeFeed.watch(browse) || homeFeedOwed) stampShownHomeFeed(browse);
  const rows = homeFeed.take(inputs.some((v, i) => v !== homeDrawnFor[i]));
  homeDrawnFor = inputs;
  let done = true;
  const asks = [];
  const waiting = [];
  const teach = [];
  for (const row of rows) {
    if (!browse.contains(row)) continue;
    const was = row.getAttribute("data-ytr-chan");
    const ck = subsRowChannelKey(row);
    if (ck !== was) {
      markRow(row, "data-ytr-chan", ck);
      if (was || forms.names.has(ck) || row.querySelector(BLOCKED_LOCKUP)) restampLockupsBlocked(row);
      done = false;
    }
    if (!ck && !homeRowHasNoChannel(row)) {
      homeFeed.again(row);
      done = false;
    }
    let blocked = !!ck && forms.names.has(ck);
    if (blocked) {
      if (askForPair(row, ck, forms, asks, teach)) homeFeed.again(row);
    } else if (linkLeavesDoubt(ck, forms)) blocked = dataBlocked(row, asks, waiting);
    if (blocked !== null && blocked !== row.hasAttribute("data-ytr-blocked")) {
      row.toggleAttribute("data-ytr-blocked", blocked);
      done = false;
    }
    if (blocked === false) unblockOnlyLockup(row);
    if (peekOn || row.hasAttribute("data-ytr-vid")) {
      const vid = subsRowVideoId(row);
      if (vid !== row.getAttribute("data-ytr-vid")) {
        markRow(row, "data-ytr-vid", vid);
        done = false;
      }
      if (listView) applyReadState(row, vid);
    }
  }
  if (stampWaitingRows(asks, waiting, teach)) done = false;
  for (const row of waiting) if (!currentAnswer(row)) homeFeed.again(row);
  homeFeed.settle();
  return done;
}

function unblockOnlyLockup(row) {
  const lockup = row.querySelector(BLOCKED_LOCKUP);
  if (lockup && holdsOnly(row, lockup)) markBlocked(lockup, false);
}

function restampLockupsBlocked(row) {
  for (const lockup of row.getElementsByTagName("yt-lockup-view-model")) {
    lockup.toggleAttribute("data-ytr-blocked", rowBlockedBy(lockup, blockRowChannelKey(lockup)));
  }
}

function homeRowHasNoChannel(row) {
  if (
    row.querySelector(
      'ytd-ad-slot-renderer, ad-slot-view-model, ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, a[href^="/shorts/"]'
    )
  )
    return true;
  const byline = subsRowByline(row);
  return !!byline && subsBylineHydrated(byline);
}

const decorateHomeWithRetry = makeBoundedRetry(() => (decorateHome() ? "idle" : false), 300, 4000, 3);

window.addEventListener("popstate", decorateHomeWithRetry);
window.addEventListener("yt-navigate-finish", decorateHomeWithRetry);

function mutateBlocked(fn, done) {
  writeSync(BLOCKED_KEY, fn, done);
}

function placeBlock(b, key, other, at) {
  if (!other) {
    if (!b[key]) b[key] = at;
  } else if (b[key]) joinBlockedNames(b, key, other);
  else if (b[other]) b[other] = blockTime(b[other]) + " " + key;
  else b[key] = at + " " + other;
}

function fitBlock(b, key, other, at) {
  const was = Object.assign({}, b);
  const attempt = (name) => {
    for (const k of Object.keys(b)) delete b[k];
    Object.assign(b, was);
    placeBlock(b, key, name, at);
    const older = Object.keys(b)
      .filter((k) => k !== key && k !== other && blockOther(b[k]))
      .sort((x, y) => blockTime(b[x]) - blockTime(b[y]));
    for (const k of older) {
      if (syncBytes(BLOCKED_KEY, b) <= ITEM_CAP) return true;
      b[k] = blockTime(b[k]);
    }
    return syncBytes(BLOCKED_KEY, b) <= ITEM_CAP;
  };
  if (!attempt(other) && other && !was[other]) attempt(null);
}

function blockCreator(key, other) {
  if (!key || blockedName(key)) return;
  const at = Date.now();
  const next = Object.assign({}, blockedCache);
  placeBlock(next, key, other, at);
  blockedCache = next;
  mutateBlocked(
    (b) => fitBlock(b, key, other, at),
    (ok) => {
      if (ok) return;
      blockedCache = syncValue(syncRaw, BLOCKED_KEY);
      reapplyBlockedSweep();
    }
  );
  reapplyBlockedSweep();
}

const BLOCK_PLAYLIST_CONTEXTS = [
  "ytd-playlist-video-renderer",
  "ytd-playlist-video-list-renderer",
  "yt-playlist-video-list-view-model",
  "ytd-playlist-panel-renderer",
  'ytd-browse[page-subtype="playlist"]',
].join(",");

const BLOCK_EXCLUDED =
  'ytd-browse[page-subtype="subscriptions"], ytd-browse[page-subtype="channels"], ' + BLOCK_PLAYLIST_CONTEXTS;

const BLOCK_STAMP_ROWS = "ytd-compact-video-renderer, ytd-grid-video-renderer, yt-lockup-view-model";
const BLOCK_RICH_ROWS =
  'ytd-browse:not([page-subtype="home"]):not([page-subtype="subscriptions"]):not([page-subtype="channels"]):not([page-subtype="playlist"]) ytd-rich-item-renderer';
const BLOCK_SWEEP_ROWS = BLOCK_STAMP_ROWS + ", " + BLOCK_RICH_ROWS;
const CHANNEL_ASK_EVENT = "yt-rework:channels";
const CHANNEL_ASK_ATTR = "data-ytr-ask";
const CHANNEL_ID_ATTR = "data-ytr-ask-id";
const CHANNEL_HANDLE_ATTR = "data-ytr-ask-handle";
const CHANNEL_NONE_ATTR = "data-ytr-ask-none";
const ANSWER_ID = /^UC[\w-]{22}$/;
const ANSWER_HANDLE = /^\/@[\p{L}\p{N}\p{M}._%-]{1,100}$/u;
const channelAnswers = new WeakMap();
let blockedFormsOf = null;
let blockedForms = null;
const LEARN_HEADROOM = 512;
const ID_ATTACH_BYTES = 22;

function blockedNameForms() {
  if (blockedFormsOf !== blockedCache) {
    const names = new Set();
    const paired = new Set();
    const single = [];
    const channelName = (name) => name[0] === "@" || name.startsWith("UC");
    let ask = false;
    for (const key of Object.keys(blockedCache)) {
      if (!blockedCache[key]) continue;
      const other = blockOther(blockedCache[key]);
      names.add(key);
      if (channelName(key) || (other && channelName(other))) ask = true;
      if (other) {
        names.add(other);
        paired.add(key);
        paired.add(other);
      } else single.push(key);
    }
    const lacking = (prefix) => single.some((key) => key.startsWith(prefix) && !paired.has(key));
    const room = fitsIn(BLOCKED_KEY, blockedCache, ITEM_CAP - LEARN_HEADROOM - ID_ATTACH_BYTES);
    const lone = new Set(room ? single.filter((key) => channelName(key) && !paired.has(key)) : []);
    blockedFormsOf = blockedCache;
    blockedForms = { any: names.size > 0, names, ask, lone, idOnly: lacking("UC"), handleOnly: lacking("@") };
  }
  return blockedForms;
}

function blockedName(name) {
  return !!name && blockedNameForms().names.has(name);
}

function linkLeavesDoubt(key, forms) {
  if (!key) return forms.ask;
  if (key[0] === "@") return forms.idOnly;
  return key.startsWith("UC") ? forms.handleOnly : forms.ask;
}

function blockedPairWork(b, handle, id) {
  const onHandle = b[handle];
  const onId = b[id];
  const handleOther = blockOther(onHandle);
  const idOther = blockOther(onId);
  if ((handleOther && handleOther !== id) || (idOther && idOther !== handle)) return false;
  if (onHandle && onId) return true;
  if (onHandle ? handleOther : !onId || idOther) return false;
  const joining = onHandle ? id : handle;
  const owner = onHandle ? handle : id;
  return !Object.keys(b).some((k) => k !== owner && blockOther(b[k]) === joining);
}

function joinBlockedNames(b, handle, id) {
  if (!blockedPairWork(b, handle, id)) return false;
  const onHandle = b[handle];
  const onId = b[id];
  if (onHandle && onId) {
    b[handle] = Math.max(blockTime(onHandle), blockTime(onId)) + " " + id;
    delete b[id];
  } else if (onHandle) b[handle] = blockTime(onHandle) + " " + id;
  else b[id] = blockTime(onId) + " " + handle;
  return true;
}

const LEARN_SETTLE_MS = 1000;
const LEARN_GAP_MS = 10000;
const learnedPairs = new Map();
const refusedPairs = new Set();
const settledNames = new Set();
const pairAsks = new Map();
const pairAskedRows = new WeakMap();
const PAIR_ASK_MAX = 3;
let learnTimer = 0;
let learnBusy = false;
let learnWroteAt = 0;

function learnBlockedPair(handle, id) {
  const pair = handle + " " + id;
  if (!reworkEnabled || learnedPairs.has(pair) || refusedPairs.has(pair)) return;
  if (!blockedPairWork(blockedCache, handle, id)) {
    if (blockOther(blockedCache[handle]) === id || blockOther(blockedCache[id]) === handle) return;
    refusedPairs.add(pair);
    settledNames.add(handle);
    settledNames.add(id);
    return;
  }
  learnedPairs.set(pair, [handle, id]);
  settledNames.add(handle);
  settledNames.add(id);
  scheduleLearnedWrite();
}

function scheduleLearnedWrite() {
  if (learnTimer || learnBusy || !learnedPairs.size) return;
  const wait = Math.max(LEARN_SETTLE_MS, learnWroteAt + LEARN_GAP_MS - Date.now());
  learnTimer = setTimeout(writeLearnedPairs, wait);
}

function writeLearnedPairs() {
  learnTimer = 0;
  const pairs = [...learnedPairs.values()].filter(([h, i]) => blockedPairWork(blockedCache, h, i));
  learnedPairs.clear();
  if (!reworkEnabled || !pairs.length) return;
  learnBusy = true;
  learnWroteAt = Date.now();
  let skipped = [];
  writeSync(
    BLOCKED_KEY,
    (b) => {
      skipped = [];
      const merges = pairs.filter(([h, i]) => b[h] && b[i]);
      for (const [h, i] of merges.concat(pairs.filter((p) => merges.indexOf(p) < 0))) {
        const was = [b[h], b[i]];
        if (!joinBlockedNames(b, h, i) || (was[0] && was[1]) || syncBytes(BLOCKED_KEY, b) <= ITEM_CAP - LEARN_HEADROOM) continue;
        [h, i].forEach((name, n) => {
          if (was[n] === undefined) delete b[name];
          else b[name] = was[n];
        });
        skipped.push(h + " " + i);
      }
    },
    (ok) => {
      learnBusy = false;
      (ok ? skipped : pairs.map(([h, i]) => h + " " + i)).forEach((pair) => refusedPairs.add(pair));
      scheduleLearnedWrite();
    },
    BACKGROUND_WRITE
  );
}

function blockRowLockup(row) {
  if (row.localName === "yt-lockup-view-model") return row;
  return row.localName === HOME_ROW_TAG ? row.querySelector("yt-lockup-view-model") : null;
}

function currentAnswer(row) {
  const lockup = blockRowLockup(row);
  const answer = lockup && channelAnswers.get(lockup);
  return answer && answer.vid === subsRowVideoId(lockup) ? answer : null;
}

function answeredHandle(value) {
  if (typeof value !== "string" || !ANSWER_HANDLE.test(value)) return null;
  const key = normalizeChannelKey(value);
  return key && key[0] === "@" ? key : null;
}

function answeredId(value) {
  if (typeof value !== "string" || !ANSWER_ID.test(value)) return null;
  return normalizeChannelKey("/channel/" + value) === value ? value : null;
}

function askChannelNames(asks) {
  if (!asks.length) return;
  for (const [lockup, vid] of asks) {
    lockup.removeAttribute(CHANNEL_ID_ATTR);
    lockup.removeAttribute(CHANNEL_HANDLE_ATTR);
    lockup.setAttribute(CHANNEL_ASK_ATTR, vid);
  }
  document.dispatchEvent(new CustomEvent(CHANNEL_ASK_EVENT));
  for (const [lockup, vid] of asks) {
    const handle = answeredHandle(lockup.getAttribute(CHANNEL_HANDLE_ATTR));
    const id = answeredId(lockup.getAttribute(CHANNEL_ID_ATTR));
    lockup.removeAttribute(CHANNEL_ASK_ATTR);
    lockup.removeAttribute(CHANNEL_ID_ATTR);
    lockup.removeAttribute(CHANNEL_HANDLE_ATTR);
    const none = lockup.hasAttribute(CHANNEL_NONE_ATTR);
    lockup.removeAttribute(CHANNEL_NONE_ATTR);
    if (handle || id || none) channelAnswers.set(lockup, { vid, handle, id, names: [handle, id].filter(Boolean) });
    else channelAnswers.delete(lockup);
  }
}

function blockAskAllowed(lockup) {
  if (!askHiddenHome && lockup.closest("ytd-search, ytd-browse[hidden], ytd-watch-flexy[hidden]")) return false;
  return togglesCache.hideWatchSuggestions === false || !lockup.closest("ytd-watch-flexy");
}

function dataBlocked(row, asks, waiting) {
  const lockup = blockRowLockup(row);
  const vid = lockup && subsRowVideoId(lockup);
  if (!vid) return false;
  const answer = channelAnswers.get(lockup);
  if (answer && answer.vid === vid) return answerNamesBlocked(answer);
  if (!blockAskAllowed(lockup)) return false;
  if (!asks.some((ask) => ask[0] === lockup)) asks.push([lockup, vid]);
  waiting.push(row);
  return null;
}

function askForPair(row, key, forms, asks, teach) {
  if (!forms.lone.has(key) || settledNames.has(key) || (pairAsks.get(key) || 0) >= PAIR_ASK_MAX) return false;
  if (teach.some((t) => t[1] === key)) return true;
  const lockup = blockRowLockup(row);
  const vid = lockup && subsRowVideoId(lockup);
  if (!vid) return false;
  const answer = channelAnswers.get(lockup);
  if (answer && answer.vid === vid) teachPair(answer, key);
  else if (pairAskedRows.get(lockup) !== vid && blockAskAllowed(lockup)) {
    if (!asks.some((ask) => ask[0] === lockup)) asks.push([lockup, vid]);
    teach.push([lockup, key, vid]);
  }
  return false;
}

function teachPair(answer, key) {
  if (answer.handle && answer.id && answer.names.indexOf(key) >= 0) learnBlockedPair(answer.handle, answer.id);
}

function stampWaitingRows(asks, waiting, teach) {
  if (!asks.length) return false;
  for (const [lockup, key, vid] of teach) {
    pairAsks.set(key, (pairAsks.get(key) || 0) + 1);
    pairAskedRows.set(lockup, vid);
  }
  askChannelNames(asks);
  for (const [lockup, key] of teach) {
    const answer = channelAnswers.get(lockup);
    if (answer) teachPair(answer, key);
  }
  let changed = false;
  for (const row of waiting) {
    const blocked = answerBlocks(row);
    if (blocked !== row.hasAttribute("data-ytr-blocked")) {
      row.toggleAttribute("data-ytr-blocked", blocked);
      changed = true;
    }
    if (!blocked) unblockOnlyLockup(row);
  }
  return changed;
}

function askMenuRowChannel(row) {
  if (!reworkEnabled) return;
  const lockup = blockRowLockup(row);
  const vid = lockup && subsRowVideoId(lockup);
  if (!vid) return;
  const answer = channelAnswers.get(lockup);
  if (!answer || answer.vid !== vid || !answer.names.length) askChannelNames([[lockup, vid]]);
}

function answerNamesBlocked(answer) {
  const names = blockedNameForms().names;
  if (!answer.names.some((name) => names.has(name))) return false;
  if (answer.handle && answer.id) learnBlockedPair(answer.handle, answer.id);
  return true;
}

function answerBlocks(row) {
  const answer = currentAnswer(row);
  return !!answer && answerNamesBlocked(answer);
}

function rowBlockedBy(row, key) {
  const forms = blockedNameForms();
  if (key && forms.names.has(key)) return true;
  if (!linkLeavesDoubt(key, forms)) return false;
  return answerBlocks(row);
}

function menuChannelKey(row, key) {
  const answer = currentAnswer(row);
  if (!answer) return key;
  if (!key) return answer.handle || answer.id;
  return key === answer.id && answer.handle ? answer.handle : key;
}

function menuOtherName(row, key) {
  const answer = currentAnswer(row);
  return answer && answer.id && answer.handle === key ? answer.id : null;
}

function stampBlockedRow(row, ck, forms, asks, waiting, teach, shell) {
  let blocked = !!ck && forms.names.has(ck);
  if (blocked) askForPair(row, ck, forms, asks, teach);
  else if (linkLeavesDoubt(ck, forms)) blocked = dataBlocked(row, asks, waiting);
  if (blocked === null) {
    if (shell) waiting.push(shell);
    return;
  }
  markBlocked(row, blocked);
  if (shell) markBlocked(shell, blocked);
}

function markBlocked(row, blocked) {
  if (row.hasAttribute("data-ytr-blocked") !== blocked) row.toggleAttribute("data-ytr-blocked", blocked);
}

function restampBlocked(quiet) {
  if (onSearchRoute()) return;
  const hb = homeBrowse();
  const homeLeft = !!hb && !browseLive(hb, "/");
  const forms = blockedNameForms();
  const none = !reworkEnabled || !forms.any;
  for (const row of document.querySelectorAll("[data-ytr-blocked]"))
    if ((none || row.closest(BLOCK_EXCLUDED)) && !(homeLeft && hb.contains(row))) row.removeAttribute("data-ytr-blocked");
  if (none) {
    for (const page of document.querySelectorAll(ROW_PAGES)) forgetStampedPage(page);
    return;
  }
  const plain = location.pathname === "/" || location.pathname === "/watch";
  const feed = homeFeedNeedsStamps(forms);
  const pages = [...document.querySelectorAll(ROW_PAGES)].filter(
    (page) => !(homeLeft && page === hb) && !page.matches(BLOCK_EXCLUDED) && !pageStampsHold(page, forms, plain, feed)
  );
  stampBlockedPages(pages, hb, forms, plain, feed, quiet);
}

function homeFeedNeedsStamps(forms) {
  return peekOn || togglesCache.replaceHome === false || forms.idOnly || forms.handleOnly;
}

let homeFeedOwed = false;
let askHiddenHome = false;

function stampShownHomeFeed(hb) {
  homeFeedOwed = false;
  const forms = blockedNameForms();
  if (forms.any && !pageStampsHold(hb, forms, true, true)) stampBlockedPages([hb], hb, forms, true, true);
}

function stampLeftHomeFeed() {
  const hb = homeBrowse();
  if (!homeFeedOwed || !reworkEnabled || togglesCache.replaceHome !== false || !hb || browseLive(hb, "/")) return;
  askHiddenHome = true;
  stampShownHomeFeed(hb);
  askHiddenHome = false;
}

const reusedHomeObserver = new MutationObserver((records) => {
  const page = records[0].target;
  const hb = homeBrowse();
  if (page === hb) return;
  reusedHomeObserver.disconnect();
  if (!homeFeedOwed || !reworkEnabled || onSearchRoute()) return;
  homeFeedOwed = false;
  const forms = blockedNameForms();
  if (!forms.any) return;
  askHiddenHome = true;
  stampBlockedPages([page], page, forms, true, true);
  askHiddenHome = false;
});

function oweHomeFeed(hb) {
  homeFeedOwed = true;
  reusedHomeObserver.disconnect();
  reusedHomeObserver.observe(hb, { attributes: true, attributeFilter: ["page-subtype"] });
}

function stampBlockedPages(pages, hb, forms, plain, feed, quiet) {
  const asks = [];
  const waiting = [];
  const teach = [];
  const done = new Set();
  const unfed = feed ? "" : `:not(${HOME_FEED} *)`;
  if (!feed && pages.includes(hb)) oweHomeFeed(hb);
  if (pages.includes(hb))
    for (const row of hb.querySelectorAll(HOME_ROW_TAG + unfed)) {
      const lockup = row.querySelector("yt-lockup-view-model");
      const only = !!lockup && holdsOnly(row, lockup);
      const key = blockRowChannelKey(only ? lockup : row);
      const own = row.getAttribute("data-ytr-chan") || key;
      if (only && own === key) {
        done.add(lockup);
        stampBlockedRow(lockup, key, forms, asks, waiting, teach, row);
      } else stampBlockedRow(row, own, forms, asks, waiting, teach);
    }
  const unseen = togglesCache.hideWatchSuggestions === false ? "" : `:not(${HIDDEN_SUGGESTIONS})`;
  const rows = `:is(${plain ? BLOCK_STAMP_ROWS : BLOCK_SWEEP_ROWS}):not(:is(${BLOCK_EXCLUDED}) *)${unseen}`;
  const outside = document.querySelectorAll(`${rows}:not(:is(${ROW_PAGES}) *)`);
  for (const found of [outside, ...pages.map((page) => page.querySelectorAll(page === hb ? rows + unfed : rows))])
    for (const row of found)
      if (!done.has(row))
        stampBlockedRow(row, row.getAttribute("data-ytr-chan") || blockRowChannelKey(row), forms, asks, waiting, teach);
  if (quiet) return;
  stampWaitingRows(asks, waiting, teach);
  if (asks.length) return;
  for (const page of pages) if (!page.hasAttribute("hidden")) noteStampedPage(page, forms, plain, feed);
}

function blockedOnlyJoined(prev) {
  const before = new Set();
  for (const key of Object.keys(prev)) {
    if (!prev[key]) continue;
    before.add(key);
    const other = blockOther(prev[key]);
    if (other) before.add(other);
  }
  const after = blockedNameForms().names;
  for (const name of before) if (!after.has(name)) return false;
  return Object.keys(blockedCache).every((key) => !blockedCache[key] || before.has(key));
}

function restampJoinedNames() {
  if (!blockedSweepTimer) return restampBlocked(true);
  const pending =
    pageChangedSinceRestamp ||
    restampInputObserver.takeRecords().length > 0 ||
    restampedPath !== location.pathname ||
    restampedEnabled !== reworkEnabled;
  restampInputObserver.disconnect();
  restampBlocked(true);
  watchRestampInputs();
  pageChangedSinceRestamp = pending;
}

const RESTAMP_INPUT_ATTRIBUTES = [
  "href", "class", "id", "hidden", "page-subtype", "data-ytr-chan", "data-ytr-blocked",
];
const RESTAMP_INPUTS = {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: RESTAMP_INPUT_ATTRIBUTES,
};
let blockedSweepTimer = null;
let pageChangedSinceRestamp = false;
let restampedPath = null;
let restampedEnabled = null;
let restampedBlocked = null;
const ROW_PAGES = "ytd-browse, ytd-watch-flexy";
const HOME_FEED = "ytd-rich-grid-renderer";
const HIDDEN_SUGGESTIONS = ":is(#related, ytd-watch-next-secondary-results-renderer) *";
const stampedPages = new WeakMap();

function forgetStampedPage(page) {
  const stamped = stampedPages.get(page);
  if (stamped) stamped.observer.disconnect();
  stampedPages.delete(page);
}

function noteStampedPage(page, forms, plain, feed) {
  forgetStampedPage(page);
  const stamped = { forms, plain, feed, toggles: togglesCache, changed: false };
  stamped.note = (records) => {
    if (records.every((rec) => rec.target === page && rec.attributeName === "hidden")) return;
    stamped.changed = true;
    stamped.observer.disconnect();
  };
  stamped.observer = new MutationObserver(stamped.note);
  stamped.observer.observe(page, RESTAMP_INPUTS);
  stampedPages.set(page, stamped);
}

function pageStampsHold(page, forms, plain, feed) {
  const stamped = stampedPages.get(page);
  if (!stamped || stamped.forms !== forms || stamped.toggles !== togglesCache) return false;
  if ((stamped.plain && !plain) || (feed && !stamped.feed)) return false;
  stamped.note(stamped.observer.takeRecords());
  return !stamped.changed;
}

const restampInputObserver = new MutationObserver(() => {
  pageChangedSinceRestamp = true;
  restampInputObserver.disconnect();
});

function watchRestampInputs() {
  pageChangedSinceRestamp = false;
  restampedPath = location.pathname;
  restampedEnabled = reworkEnabled;
  restampedBlocked = blockedCache;
  restampInputObserver.observe(document, RESTAMP_INPUTS);
}

function restampInputsChanged() {
  return (
    pageChangedSinceRestamp ||
    restampInputObserver.takeRecords().length > 0 ||
    restampedPath !== location.pathname ||
    restampedEnabled !== reworkEnabled ||
    restampedBlocked !== blockedCache
  );
}

const LATE_ROW_OPTIONS = { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] };
const LATE_ROW_BROWSE =
  'ytd-browse:not([hidden]):not([page-subtype="home"]):not([page-subtype="subscriptions"]):not([page-subtype="channels"]):not([page-subtype="playlist"])';
let lateRowObserver = null;

function lateRowRoots() {
  if (location.pathname !== "/watch") return document.querySelectorAll(LATE_ROW_BROWSE);
  if (togglesCache.hideWatchSuggestions !== false) return [];
  return document.querySelectorAll("#related, ytd-watch-next-secondary-results-renderer");
}

function watchLateBlockedRows() {
  if (!reworkEnabled || isEmptyKind(blockedCache) || onSearchRoute()) return;
  const roots = lateRowRoots();
  if (!roots.length) return;
  if (!lateRowObserver) lateRowObserver = new MutationObserver(stampLateBlockedRows);
  for (const root of roots) lateRowObserver.observe(root, LATE_ROW_OPTIONS);
}

function stampLateBlockedRows(records) {
  if (onSearchRoute()) return;
  const rich = location.pathname !== "/watch" && location.pathname !== "/";
  const selector = rich ? BLOCK_SWEEP_ROWS : BLOCK_STAMP_ROWS;
  const rows = new Set();
  let lastTarget = null;
  for (const record of records) {
    if (record.target !== lastTarget) {
      lastTarget = record.target;
      const row = lastTarget.closest(selector);
      if (row) rows.add(row);
      const outer = rich && row && row.localName !== HOME_ROW_TAG && row.parentElement;
      const richRow = outer && outer.closest(BLOCK_RICH_ROWS);
      if (richRow) rows.add(richRow);
    }
    for (const node of record.addedNodes) {
      if (node.nodeType !== 1) continue;
      const isRow = node.matches(selector);
      if (isRow) rows.add(node);
      if ((!isRow || node.localName === HOME_ROW_TAG) && node.firstElementChild)
        for (const row of node.querySelectorAll(selector)) rows.add(row);
    }
  }
  const forms = blockedNameForms();
  const asks = [];
  const waiting = [];
  const teach = [];
  for (const row of rows) {
    if (!row.isConnected) continue;
    if (!forms.any || row.closest(BLOCK_EXCLUDED)) markBlocked(row, false);
    else stampBlockedRow(row, row.getAttribute("data-ytr-chan") || blockRowChannelKey(row), forms, asks, waiting, teach);
  }
  stampWaitingRows(asks, waiting, teach);
}

function stopBlockedSweep() {
  if (blockedSweepTimer) clearInterval(blockedSweepTimer);
  blockedSweepTimer = null;
  restampInputObserver.disconnect();
  if (lateRowObserver) lateRowObserver.disconnect();
}

function reapplyBlockedSweep() {
  stopBlockedSweep();
  if (onSearchRoute()) return;
  const idle = () =>
    (!reworkEnabled || isEmptyKind(blockedCache)) && !document.querySelector("[data-ytr-blocked]");
  if (idle()) return;
  restampBlocked();
  if (idle()) return;
  watchRestampInputs();
  let ticks = 0;
  blockedSweepTimer = setInterval(() => {
    if (restampInputsChanged()) {
      restampInputObserver.disconnect();
      restampBlocked();
      watchRestampInputs();
    }
    if (++ticks >= 12) {
      stopBlockedSweep();
      watchLateBlockedRows();
    }
  }, 400);
}

window.addEventListener("popstate", reapplyBlockedSweep);
window.addEventListener("yt-navigate-finish", reapplyBlockedSweep);

let lastBlockDebug = "";
let blockDebugLoud = false;
function blockDebug(reason) {
  if (reason === lastBlockDebug) return;
  lastBlockDebug = reason;
  try {
    (blockDebugLoud ? console.log : console.debug)("[LearnTube] block-menu:", reason);
  } catch (_) {
  }
}

function readBlockDebugSwitch() {
  try {
    blockDebugLoud = localStorage.getItem("ytrDebug") === "1";
  } catch (_) {
  }
}

const NATIVE_BLOCK_ITEM_CLASS = "ytr-native-block";
const NATIVE_BLOCK_SEP_CLASS = "ytr-native-block-sep";
const NATIVE_BLOCK_WIZ_CLASS = "ytr-native-block--wiz";

const BLOCK_ROW_SELECTOR = [
  "ytd-video-renderer",
  "ytd-rich-item-renderer",
  "yt-lockup-view-model",
  "ytd-compact-video-renderer",
  "ytd-grid-video-renderer",
  "ytd-channel-renderer",
].join(",");

const BLOCK_TRIGGER_SELECTOR =
  'button, yt-icon-button, button-view-model, ytd-menu-renderer, tp-yt-paper-icon-button, [role="button"]';

const BLOCK_TRIGGER_EXCLUDE_SELECTOR =
  "ytd-subscribe-button-renderer, yt-subscribe-button-view-model, subscribe-button-view-model, #subscribe-button, ytd-subscription-notification-toggle-button-renderer, ytd-subscription-notification-toggle-button-renderer-next";

let lastMenuRow = null;
let lastMenuAt = 0;
const MENU_TRIGGER_MAX_AGE_MS = 4000;

const BLOCK_META_SCOPE_SELECTOR = [
  ".yt-lockup-metadata-view-model__metadata",
  ".ytLockupMetadataViewModelMetadata",
  ".yt-content-metadata-view-model-wiz",
  "#channel-info",
  "#byline-container",
  "ytd-channel-name",
  "#avatar-link",
  ".yt-lockup-view-model__content-image",
].join(",");

const BLOCK_META_LINKS =
  `:scope :is(${BLOCK_META_SCOPE_SELECTOR}) ` + 'a:is([href*="/@"], [href*="/channel/"], [href*="/c/"], [href*="/user/"])';

function blockRowChannelKey(row) {
  if (!row) return null;
  for (const link of row.querySelectorAll(BLOCK_META_LINKS)) {
    const ck = normalizeChannelKey(link.getAttribute("href"));
    if (ck) return ck;
  }
  return subsRowChannelKey(row);
}

function rememberMenuTrigger(e) {
  if (onSearchRoute()) {
    removeNativeBlockItem();
    lastMenuRow = null;
    lastMenuAt = 0;
    return;
  }
  const t = e.target;
  if (!t || !t.closest) return;
  if (t.closest("." + NATIVE_BLOCK_ITEM_CLASS)) return;
  removeNativeBlockItem();
  const row = t.closest(BLOCK_ROW_SELECTOR);
  const isTrigger =
    !!row &&
    !row.closest(BLOCK_PLAYLIST_CONTEXTS) &&
    !t.closest("a[href]") &&
    !t.closest(BLOCK_TRIGGER_EXCLUDE_SELECTOR) &&
    !!t.closest(BLOCK_TRIGGER_SELECTOR);
  lastMenuRow = isTrigger ? row : null;
  lastMenuAt = isTrigger ? Date.now() : 0;
  if (isTrigger) askMenuRowChannel(row);
  if (row) {
    lastBlockDebug = "";
    readBlockDebugSwitch();
    blockDebug(
      isTrigger
        ? "armed row <" +
            row.tagName.toLowerCase() +
            "> chan=" +
            (menuChannelKey(row, blockRowChannelKey(row)) || "none")
        : "click inside <" +
            row.tagName.toLowerCase() +
            "> was not a menu trigger (link / excluded / no button)"
    );
    if (isTrigger) [60, 200, 500].forEach((ms) => setTimeout(tryInjectNativeBlockItem, ms));
  }
}
document.addEventListener("click", rememberMenuTrigger, true);

function popupContainer() {
  return document.querySelector("ytd-popup-container");
}

function isDropdownOpen(d) {
  if (typeof d.opened === "boolean") return d.opened;
  if (d.getAttribute("aria-hidden") === "true") return false;
  if (d.style && d.style.display === "none") return false;
  return true;
}

function isElementVisible(el) {
  if (!el || !el.getBoundingClientRect) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 8 || r.height < 8) return false;
  const cs = getComputedStyle(el);
  return (
    cs.display !== "none" && cs.visibility !== "hidden" && cs.opacity !== "0"
  );
}

const NATIVE_MENU_EXCLUDE_SELECTOR =
  "ytd-notification-preference-toggle-renderer, ytd-subscription-notification-toggle-button-renderer, yt-notification-preference-sheet-view-model";

function openNativeMenu() {
  const pc = popupContainer();
  if (!pc) return null;
  const drops = pc.querySelectorAll("tp-yt-iron-dropdown");
  for (let i = 0; i < drops.length; i++) {
    const d = drops[i];
    if (!isDropdownOpen(d)) continue;
    if (!isElementVisible(d)) continue;
    if (d.querySelector(NATIVE_MENU_EXCLUDE_SELECTOR)) continue;
    const menu = d.querySelector("ytd-menu-popup-renderer");
    if (menu) {
      const list =
        menu.querySelector("#items") || menu.querySelector("tp-yt-paper-listbox");
      if (list) return { drop: d, list: list, gen: "legacy" };
    }
    const sheet = d.querySelector("yt-contextual-sheet-layout");
    if (sheet) {
      const items = sheet.querySelectorAll("yt-list-item-view-model");
      const list = items.length ? items[items.length - 1].parentElement : null;
      if (list) return { drop: d, list: list, gen: "wiz" };
    }
  }
  return null;
}

let nativeBlockDrop = null;

function removeNativeBlockItem() {
  document
    .querySelectorAll("." + NATIVE_BLOCK_ITEM_CLASS + ", ." + NATIVE_BLOCK_SEP_CLASS)
    .forEach((n) => n.remove());
  nativeBlockDrop = null;
}

function closeNativeMenu() {
  const pc = popupContainer();
  if (!pc) return;
  let closed = false;
  pc.querySelectorAll("tp-yt-iron-dropdown").forEach((d) => {
    if (!isDropdownOpen(d)) return;
    if (typeof d.close === "function") {
      try {
        d.close();
        closed = true;
      } catch (_) {
      }
    }
  });
  if (closed) return;
  const esc = (type) =>
    new KeyboardEvent(type, {
      key: "Escape",
      code: "Escape",
      keyCode: 27,
      which: 27,
      bubbles: true,
      composed: true,
      cancelable: true,
    });
  document.dispatchEvent(esc("keydown"));
  document.dispatchEvent(esc("keyup"));
}

const BLOCKED_NAMES_KEY = "blockedNames";
const BLOCKED_NAME_MAX = 80;

function rowChannelText(row) {
  const linked = subsRowChannelName(row);
  if (linked) return linked;
  const byline = subsRowByline(row);
  const first =
    byline &&
    byline.querySelector(".ytContentMetadataViewModelMetadataText, .yt-content-metadata-view-model__metadata-text, span");
  return first ? first.textContent.trim() : "";
}

function keepBlockedName(id, name) {
  if (!name) return;
  writeLocal(BLOCKED_NAMES_KEY, (names) => {
    const live = blockedNameForms().names;
    Object.keys(names).forEach((key) => {
      if (!live.has(key)) delete names[key];
    });
    names[id] = name.slice(0, BLOCKED_NAME_MAX);
    return true;
  });
}

function onNativeBlockActivate(e) {
  e.preventDefault();
  e.stopPropagation();
  if (orphaned()) {
    closeNativeMenu();
    removeNativeBlockItem();
    return;
  }
  const item = e.currentTarget;
  const ck = item && item.dataset ? item.dataset.ytrChan : null;
  const live = lastMenuRow && document.contains(lastMenuRow)
    ? menuChannelKey(lastMenuRow, blockRowChannelKey(lastMenuRow))
    : null;
  if (!ck || live !== ck) {
    blockDebug("activate: refused — row re-verify gave " + live + ", row was built for " + ck);
    closeNativeMenu();
    removeNativeBlockItem();
    return;
  }
  const other = menuOtherName(lastMenuRow, ck);
  blockCreator(ck, other);
  if (!other && ck.startsWith("UC")) keepBlockedName(ck, rowChannelText(lastMenuRow));
  closeNativeMenu();
  removeNativeBlockItem();
}

function buildNativeBlockItem(ck, gen) {
  const wiz = gen === "wiz";
  const sep = document.createElement("div");
  sep.className = NATIVE_BLOCK_SEP_CLASS;
  if (wiz) sep.classList.add(NATIVE_BLOCK_WIZ_CLASS);
  const item = document.createElement("div");
  item.className = NATIVE_BLOCK_ITEM_CLASS;
  if (wiz) item.classList.add(NATIVE_BLOCK_WIZ_CLASS);
  item.setAttribute("role", "menuitem");
  item.setAttribute("tabindex", "0");
  item.dataset.ytrChan = ck;
  if (wiz) {
    const icon = document.createElement("span");
    icon.className = "ytr-native-block-icon";
    icon.textContent = "🚫";
    icon.setAttribute("aria-hidden", "true");
    item.appendChild(icon);
  }
  const label = document.createElement("span");
  label.className = "ytr-native-block-label";
  label.textContent = wiz ? "Block this channel" : "🚫 Block this channel";
  item.appendChild(label);
  item.addEventListener("click", onNativeBlockActivate);
  item.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " ") onNativeBlockActivate(ev);
  });
  return { sep: sep, item: item };
}

function injectNativeBlockItem() {
  const open = openNativeMenu();
  if (!open) {
    blockDebug(
      "no open menu found (no visible tp-yt-iron-dropdown holding a menu-popup-renderer or a contextual sheet)"
    );
    return;
  }
  const list = open.list;
  const existing = document.querySelector("." + NATIVE_BLOCK_ITEM_CLASS);
  const dropOurs = () => removeNativeBlockItem();
  if (!reworkEnabled) {
    blockDebug("master switch is off — plain YouTube, no row");
    return dropOurs();
  }
  if (existing && nativeBlockDrop === open.drop) {
    if (existing.parentElement !== list || existing.nextElementSibling) {
      const sep = document.querySelector("." + NATIVE_BLOCK_SEP_CLASS);
      if (sep) list.appendChild(sep);
      list.appendChild(existing);
    }
    return;
  }
  if (
    !list.querySelector(
      "ytd-menu-service-item-renderer, ytd-menu-navigation-item-renderer, yt-list-item-view-model"
    )
  ) {
    blockDebug("menu shape unrecognised (" + open.gen + ") — no item rows in the list");
    return dropOurs();
  }

  const row = lastMenuRow;
  const fresh =
    !!row &&
    document.contains(row) &&
    Date.now() - lastMenuAt < MENU_TRIGGER_MAX_AGE_MS;
  if (!fresh) {
    blockDebug(
      "no fresh row remembered — this menu wasn't opened from a video row's ⋮"
    );
    return dropOurs();
  }
  const linked = blockRowChannelKey(row);
  const ck = menuChannelKey(row, linked);
  if (!ck) {
    blockDebug("no channel link or channel answer for <" + row.tagName.toLowerCase() + ">");
    return dropOurs();
  }
  if (blockedName(ck) || rowBlockedBy(row, linked)) {
    blockDebug(ck + " is already blocked — nothing to offer");
    return dropOurs();
  }

  dropOurs();
  const built = buildNativeBlockItem(ck, open.gen);
  list.appendChild(built.sep);
  list.appendChild(built.item);
  window.dispatchEvent(new Event("resize"));
  nativeBlockDrop = open.drop;
  blockDebug("injected into the " + open.gen + " menu for " + ck);
}

function tryInjectNativeBlockItem() {
  if (onSearchRoute()) {
    removeNativeBlockItem();
    return;
  }
  try {
    injectNativeBlockItem();
  } catch (err) {
    blockDebug("threw: " + (err && err.message));
  }
}

let nativeMenuObserver = null;
let nativeMenuTimer = null;

function wireNativeBlockMenu() {
  if (nativeMenuObserver) return true;
  if (!reworkEnabled) return true;
  const pc = popupContainer();
  if (!pc) {
    blockDebug("ytd-popup-container not hydrated yet — will retry");
    return false;
  }
  nativeMenuObserver = new MutationObserver(() => {
    if (nativeMenuTimer) return;
    if (!nativeBlockDrop && !(lastMenuRow && Date.now() - lastMenuAt < MENU_TRIGGER_MAX_AGE_MS)) return;
    nativeMenuTimer = setTimeout(() => {
      nativeMenuTimer = null;
      tryInjectNativeBlockItem();
    }, 30);
  });
  nativeMenuObserver.observe(pc, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-hidden", "hidden", "style"],
  });
  return true;
}

function unwireNativeBlockMenu() {
  if (nativeMenuObserver) {
    nativeMenuObserver.disconnect();
    nativeMenuObserver = null;
  }
  if (nativeMenuTimer) {
    clearTimeout(nativeMenuTimer);
    nativeMenuTimer = null;
  }
}

const wireNativeBlockMenuWithRetry = makeBoundedRetry(
  wireNativeBlockMenu,
  400,
  15000
);
window.addEventListener("yt-navigate-finish", wireNativeBlockMenuWithRetry);

const PLAYLIST_ADD_ID = "ytr-pl-add";
const PLAYLIST_ADD_WRAP_CLASS = "ytr-pl-add-wrap";

const PLAYLIST_ACTION_ROW_SELECTORS = [
  "yt-page-header-view-model yt-flexible-actions-view-model",
  "yt-page-header-view-model .page-header-view-model-wiz__page-header-headline-buttons",
  "ytd-playlist-header-renderer .metadata-action-bar",
  "ytd-playlist-header-renderer #play-buttons",
  "ytd-playlist-sidebar-primary-info-renderer #play-buttons",
  "yt-page-header-view-model",
  "ytd-playlist-header-renderer",
  "ytd-playlist-sidebar-primary-info-renderer",
];
const PLAYLIST_HEADER_ROOTS =
  "yt-page-header-view-model, ytd-playlist-header-renderer, ytd-playlist-sidebar-primary-info-renderer";

function currentPlaylistKey() {
  return sanitizePlaylistId(currentListId());
}

function isPlaylistPage() {
  return location.pathname === "/playlist" && !!currentPlaylistKey();
}

function isVisibleHeaderCandidate(el) {
  if (!el || el.closest("ytd-browse[hidden], [hidden]")) return false;
  const browse = el.closest("ytd-browse[page-subtype]");
  if (browse && browse.getAttribute("page-subtype") !== "playlist") return false;
  return el.checkVisibility() || getComputedStyle(el).display === "contents";
}

function playlistActionRow() {
  for (let i = 0; i < PLAYLIST_ACTION_ROW_SELECTORS.length; i++) {
    const nodes = document.querySelectorAll(PLAYLIST_ACTION_ROW_SELECTORS[i]);
    for (let j = 0; j < nodes.length; j++) {
      if (isVisibleHeaderCandidate(nodes[j])) return nodes[j];
    }
  }
  return null;
}

function topicsWithPlaylist(listId) {
  return topicsCache.filter((t) =>
    (Array.isArray(t.playlists) ? t.playlists : []).some(
      (p) => p && p.id === listId
    )
  );
}

function playlistAddWrap() {
  return document.getElementById(PLAYLIST_ADD_ID);
}

function closePlaylistPanel(focusBtn) {
  const wrap = playlistAddWrap();
  const panel = wrap && wrap.querySelector(".ytr-pl-panel");
  if (panel) panel.remove();
  document.removeEventListener("mousedown", onPlaylistPanelOutside, true);
  document.removeEventListener("keydown", onPlaylistPanelKeydown, true);
  window.removeEventListener("scroll", onPlaylistPanelViewport, true);
  window.removeEventListener("resize", onPlaylistPanelViewport);
  restorePlaylistPanelScroll();
  playlistPanelScrollMarks = [];
  const btn = wrap && wrap.querySelector(".ytr-pl-add-btn");
  if (btn) {
    btn.setAttribute("aria-expanded", "false");
    if (focusBtn) btn.focus({ preventScroll: true });
  }
}

function placePlaylistPanel() {
  const wrap = playlistAddWrap();
  const panel = wrap && wrap.querySelector(".ytr-pl-panel");
  if (!panel) return;
  const GAP = 8;
  const set = (prop, px) => panel.style.setProperty(prop, px + "px", "important");
  set("top", 0);
  set("left", 0);
  const origin = panel.getBoundingClientRect();
  const a = (wrap.querySelector(".ytr-pl-add-btn") || wrap).getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const mast = document.getElementById("masthead-container");
  const ceiling = (mast ? Math.max(0, mast.getBoundingClientRect().bottom) : 0) + GAP;
  const rtl = getComputedStyle(wrap).direction === "rtl";
  const cc = document.querySelector("tp-yt-app-drawer[swipe-open] #contentContainer");
  const ccBox = cc && cc.getBoundingClientRect();
  const strip = cc ? parseFloat(getComputedStyle(cc, "::after").width) || 0 : 0;
  const rightDrawer = !!ccBox && ccBox.left + ccBox.right > vw;
  const minLeft = (ccBox && !rightDrawer ? Math.max(0, ccBox.right + strip) : 0) + GAP;
  const maxRight = (ccBox && rightDrawer ? Math.min(vw, ccBox.left - strip) : vw) - GAP;
  const below = vh - GAP - (a.bottom + GAP);
  const above = a.top - GAP - ceiling;
  const want = panel.scrollHeight;
  const up = want > below && above > below;
  const room = Math.max(0, Math.min(up ? above : below, vh * 0.6));
  set("max-height", room);
  set("top", (up ? a.top - GAP - Math.min(want, room) : a.bottom + GAP) - origin.top);
  const w = panel.offsetWidth;
  set("left", Math.max(minLeft, Math.min(rtl ? a.right - w : a.left, maxRight - w)) - origin.left);
}

let playlistPanelScrollMarks = [];
function restorePlaylistPanelScroll() {
  playlistPanelScrollMarks.forEach((m) => {
    if (m.el.scrollLeft !== m.left) m.el.scrollLeft = m.left;
  });
}

function playlistPanelGone() {
  const wrap = playlistAddWrap();
  return !wrap || !wrap.querySelector(".ytr-pl-panel") || !isPlaylistAddWrapLive(wrap);
}

function onPlaylistPanelViewport(e) {
  if (playlistPanelGone()) return closePlaylistPanel(false);
  const wrap = playlistAddWrap();
  if (e && e.target instanceof Node && wrap.contains(e.target)) return;
  restorePlaylistPanelScroll();
  placePlaylistPanel();
}

function onPlaylistPanelOutside(e) {
  if (playlistPanelGone()) return closePlaylistPanel(false);
  if (playlistAddWrap().contains(e.target)) return;
  closePlaylistPanel(false);
}

function onPlaylistPanelKeydown(e) {
  if (playlistPanelGone()) return closePlaylistPanel(false);
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key !== "Escape") return;
  e.stopPropagation();
  closePlaylistPanel(true);
}

let playlistToastTimer = null;
function showPlaylistAddToast(text) {
  const wrap = playlistAddWrap();
  if (!wrap) return;
  const old = wrap.querySelector(".ytr-pl-toast");
  if (old) old.remove();
  if (playlistToastTimer) clearTimeout(playlistToastTimer);
  const toast = document.createElement("div");
  toast.className = "ytr-pl-toast";
  toast.setAttribute("role", "status");
  toast.textContent = text;
  wrap.appendChild(toast);
  playlistToastTimer = setTimeout(() => {
    playlistToastTimer = null;
    toast.remove();
  }, 2000);
}

function afterPlaylistAdded(fromKeyboard) {
  closePlaylistPanel(!!fromKeyboard);
  showPlaylistAddToast("Added ✓");
  scrapePlaylistPageWithRetry();
}

function buildPlaylistPanelRow(cls, mark, label) {
  const node = document.createElement(cls === "item" ? "button" : "div");
  node.className = "ytr-pl-row" + (cls === "item" ? " ytr-pl-item" : " ytr-pl-in");
  if (cls === "item") node.type = "button";
  if (mark) {
    const m = document.createElement("span");
    m.className = "ytr-pl-row-mark";
    m.textContent = mark;
    node.appendChild(m);
  }
  const t = document.createElement("span");
  t.className = "ytr-pl-row-label";
  t.textContent = label;
  node.appendChild(t);
  return node;
}

function buildPlaylistPanel(listId) {
  const panel = document.createElement("div");
  panel.className = "ytr-pl-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Add this playlist to a topic");

  const inTopics = topicsWithPlaylist(listId);
  const inIds = inTopics.map((t) => t.id);
  const others = topicsCache.filter((t) => inIds.indexOf(t.id) === -1);

  const title = document.createElement("div");
  title.className = "ytr-pl-panel-title";
  title.textContent = inTopics.length
    ? "Already in your Library"
    : "Add to which topic?";
  panel.appendChild(title);

  inTopics.forEach((t) => {
    panel.appendChild(buildPlaylistPanelRow("in", "✓", topicDisplayName(t)));
  });

  if (inTopics.length && others.length) {
    const sub = document.createElement("div");
    sub.className = "ytr-pl-panel-sub";
    sub.textContent = "Also add to";
    panel.appendChild(sub);
  }

  others.forEach((t) => {
    const row = buildPlaylistPanelRow("item", "", topicDisplayName(t));
    row.dataset.ytrTopic = t.id;
    row.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (orphaned()) return;
      const fromKeyboard = ev.detail === 0;
      addPlaylistToTopic(t.id, listId, (ok) => {
        if (ok) afterPlaylistAdded(fromKeyboard);
        else rebuildPlaylistPanel();
      });
    });
    panel.appendChild(row);
  });

  const newBtn = document.createElement("button");
  newBtn.type = "button";
  newBtn.className = "ytr-pl-row ytr-pl-item ytr-pl-new-btn";
  newBtn.textContent = "+ New topic…";

  const form = document.createElement("div");
  form.className = "ytr-pl-new";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "ytr-pl-input";
  input.placeholder = "Topic name";
  input.setAttribute("aria-label", "New topic name");
  const ok = document.createElement("button");
  ok.type = "button";
  ok.className = "ytr-pl-ok";
  ok.textContent = "Add";
  form.appendChild(input);
  form.appendChild(ok);

  let creating = false;
  const confirmNew = (ev) => {
    if (ev) {
      ev.preventDefault();
      ev.stopPropagation();
    }
    if (orphaned() || creating) return;
    const fromKeyboard = !!ev && (ev.type === "keydown" || ev.detail === 0);
    creating = true;
    ok.setAttribute("aria-disabled", "true");
    createTopicWithPlaylist(input.value, listId, (wrote) => {
      creating = false;
      ok.removeAttribute("aria-disabled");
      if (wrote) afterPlaylistAdded(fromKeyboard);
      else rebuildPlaylistPanel();
    });
  };
  ok.addEventListener("click", confirmNew);
  input.addEventListener("keydown", (ev) => {
    ev.stopPropagation();
    if (ev.isComposing || ev.keyCode === 229) return;
    if (ev.key === "Enter") confirmNew(ev);
  });

  const bare = topicsCache.length === 0;
  if (!bare) {
    newBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      newBtn.remove();
      form.classList.add("is-open");
      placePlaylistPanel();
      input.focus({ preventScroll: true });
    });
    panel.appendChild(newBtn);
  } else {
    form.classList.add("is-open");
  }
  panel.appendChild(form);
  return { panel: panel, input: bare ? input : null };
}

function openPlaylistPanel() {
  const wrap = playlistAddWrap();
  const listId = currentPlaylistKey();
  if (!wrap || !listId) return;
  if (wrap.querySelector(".ytr-pl-panel")) return closePlaylistPanel(true);
  playlistPanelScrollMarks = [];
  for (let x = wrap.parentElement; x; x = x.parentElement) {
    if (getComputedStyle(x).overflowX === "hidden") {
      playlistPanelScrollMarks.push({ el: x, left: x.scrollLeft });
    }
  }
  const built = buildPlaylistPanel(listId);
  wrap.appendChild(built.panel);
  placePlaylistPanel();
  const btn = wrap.querySelector(".ytr-pl-add-btn");
  if (btn) btn.setAttribute("aria-expanded", "true");
  document.addEventListener("mousedown", onPlaylistPanelOutside, true);
  document.addEventListener("keydown", onPlaylistPanelKeydown, true);
  window.addEventListener("scroll", onPlaylistPanelViewport, true);
  window.addEventListener("resize", onPlaylistPanelViewport);
  if (built.input) built.input.focus({ preventScroll: true });
}

function rebuildPlaylistPanel() {
  const wrap = playlistAddWrap();
  const panel = wrap && wrap.querySelector(".ytr-pl-panel");
  if (!panel) return;
  if (panel.querySelector(".ytr-pl-new.is-open")) return;
  const listId = currentPlaylistKey();
  if (!listId) return closePlaylistPanel(false);
  const focused = document.activeElement;
  const keyboardFocus =
    panel.contains(focused) && focused.matches(":focus-visible");
  const focusedTopic = keyboardFocus ? focused.dataset.ytrTopic || "" : "";
  const scrollTop = panel.scrollTop;
  const built = buildPlaylistPanel(listId);
  panel.replaceWith(built.panel);
  placePlaylistPanel();
  built.panel.scrollTop = scrollTop;
  if (built.input) return built.input.focus({ preventScroll: true });
  if (!keyboardFocus) return;
  const items = Array.from(built.panel.querySelectorAll(".ytr-pl-item"));
  const sameTopic = focusedTopic
    ? items.find((item) => item.dataset.ytrTopic === focusedTopic)
    : null;
  const target =
    sameTopic || built.panel.querySelector(".ytr-pl-new-btn") ||
    wrap.querySelector(".ytr-pl-add-btn");
  if (!target) return;
  target.focus({ preventScroll: true });
  if (!built.panel.contains(target)) return;
  const box = built.panel.getBoundingClientRect();
  const at = target.getBoundingClientRect();
  if (at.top < box.top) built.panel.scrollTop += at.top - box.top;
  else if (at.bottom > box.bottom) built.panel.scrollTop += at.bottom - box.bottom;
}

function refreshPlaylistAddButton() {
  const wrap = playlistAddWrap();
  if (!wrap) return;
  const btn = wrap.querySelector(".ytr-pl-add-btn");
  const label = btn && btn.querySelector(".ytr-pl-add-label");
  const listId = currentPlaylistKey();
  if (!btn || !label || !listId) return;
  const saved = topicsWithPlaylist(listId).length > 0;
  const text = saved ? "✓ In your Library" : "＋ Add to LearnTube";
  if (label.textContent !== text) label.textContent = text;
  btn.classList.toggle("is-saved", saved);
  const aria = saved ? "In your LearnTube Library" : "Add this playlist to LearnTube";
  if (btn.getAttribute("aria-label") !== aria) btn.setAttribute("aria-label", aria);
}

function mountPlaylistAdd() {
  const row = playlistActionRow();
  if (!row) return false;
  const listId = currentPlaylistKey();
  if (!listId) return false;
  const wrap = document.createElement("span");
  wrap.id = PLAYLIST_ADD_ID;
  wrap.className = PLAYLIST_ADD_WRAP_CLASS;
  wrap.dataset.ytrList = listId;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ytr-pl-add-btn";
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  const label = document.createElement("span");
  label.className = "ytr-pl-add-label";
  label.textContent = "＋ Add to LearnTube";
  btn.appendChild(label);
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (orphaned()) return;
    openPlaylistPanel();
  });

  wrap.appendChild(btn);
  if (row.matches(PLAYLIST_HEADER_ROOTS)) row.appendChild(wrap);
  else row.after(wrap);
  playlistAddWatch.observe(wrap);
  playlistAddWatch.observe(row);
  playlistAddSiblings.observe(wrap.parentElement, { childList: true });
  syncPlaylistAddStamp();
  refreshPlaylistAddButton();
  return true;
}

function syncPlaylistAddStamp() {
  document.documentElement.toggleAttribute(
    "data-ytr-pl-add",
    isPlaylistAddWrapLive(playlistAddWrap())
  );
}

function onPlaylistAddMoved() {
  syncPlaylistAddStamp();
  if (isPlaylistAddWrapLive(playlistAddWrap())) return;
  closePlaylistPanel(false);
  if (isPlaylistPage() && reworkEnabled) mountPlaylistAddWithRetry();
}
const playlistAddWatch = new ResizeObserver(onPlaylistAddMoved);
const playlistAddSiblings = new MutationObserver(onPlaylistAddMoved);

function removePlaylistAdd() {
  closePlaylistPanel(false);
  if (playlistToastTimer) {
    clearTimeout(playlistToastTimer);
    playlistToastTimer = null;
  }
  playlistAddWatch.disconnect();
  playlistAddSiblings.disconnect();
  document
    .querySelectorAll("." + PLAYLIST_ADD_WRAP_CLASS)
    .forEach((n) => n.remove());
  document.documentElement.removeAttribute("data-ytr-pl-add");
}

function isPlaylistAddWrapLive(wrap) {
  if (!wrap || !document.contains(wrap)) return false;
  if (!isVisibleHeaderCandidate(wrap.parentElement)) return false;
  if (!wrap.checkVisibility()) return false;
  const row = playlistActionRow();
  if (!row) return false;
  return row.matches(PLAYLIST_HEADER_ROOTS)
    ? wrap.parentElement === row && !wrap.nextElementSibling
    : wrap.previousElementSibling === row;
}

function playlistAddTick() {
  if (!isPlaylistPage() || !reworkEnabled) {
    removePlaylistAdd();
    return true;
  }
  const wrap = playlistAddWrap();
  const many = document.querySelectorAll("." + PLAYLIST_ADD_WRAP_CLASS).length > 1;
  if (isPlaylistAddWrapLive(wrap) && !many) {
    if (wrap.dataset.ytrList !== currentPlaylistKey()) {
      closePlaylistPanel(false);
      wrap.dataset.ytrList = currentPlaylistKey();
    }
    syncPlaylistAddStamp();
    refreshPlaylistAddButton();
    return "idle";
  }
  removePlaylistAdd();
  mountPlaylistAdd();
  return false;
}

const keepPlaylistAdd = makeBoundedRetry(playlistAddTick, 300, 10000, 3);

function mountPlaylistAddWithRetry() {
  if (!isPlaylistPage() || !reworkEnabled || document.hidden) return keepPlaylistAdd();
  requestAnimationFrame(() => setTimeout(keepPlaylistAdd, 0));
}
window.addEventListener("popstate", mountPlaylistAddWithRetry);
window.addEventListener("yt-navigate-finish", mountPlaylistAddWithRetry);

let playlistAddResizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(playlistAddResizeTimer);
  playlistAddResizeTimer = setTimeout(() => {
    if (!isPlaylistPage() || !reworkEnabled) return;
    if (!isPlaylistAddWrapLive(playlistAddWrap())) mountPlaylistAddWithRetry();
  }, 250);
});

const READ_KEY = "read";
const READ_CAP = 5000;

let readCache = {};

function subsRowVideoId(row) {
  const a =
    rowPartWithId(row, "video-title-link", "a:is(#video-title-link)[href]") ||
    rowPartWithId(row, "thumbnail", "a:is(#thumbnail)[href]") ||
    row.querySelector('a[href*="watch"]');
  return videoIdFromHref(a && a.getAttribute("href"));
}

function applyReadState(row, vid) {
  if (!!readCache[vid] !== row.hasAttribute("data-ytr-read")) markRow(row, "data-ytr-read", readCache[vid] && "1");
}

const SAVED_ROW_ATTR = "data-ytr-saved";
let subsSavedFor = [];
let subsSavedMarked = false;

const OVF_TITLE_MAX = 80;
const ovfTitles = new WeakMap();

function ovfMenuName(title) {
  return title ? "Actions for " + title : "Row actions";
}

function ovfButtonName(title, saved) {
  return saved ? ovfMenuName(title) + " (saved)" : ovfMenuName(title);
}

function clipText(text, max) {
  if (text.length <= max) return text;
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  let cut = chars.slice(0, max - 1).join("");
  const space = cut.lastIndexOf(" ");
  if (space > max / 2) cut = cut.slice(0, space);
  return cut.replace(/[\s,;:–—-]+$/, "") + "…";
}

function nameOvfButton(btn, saved) {
  const label = ovfButtonName(ovfTitles.get(btn), saved);
  if (btn.getAttribute("aria-label") !== label) btn.setAttribute("aria-label", label);
}

function inSavedRow(el) {
  return savedIndex().size > 0 && !!el.closest("[" + SAVED_ROW_ATTR + "]");
}

const LOCKUP_HEADING =
  ".yt-lockup-metadata-view-model__heading-reset, .ytLockupMetadataViewModelHeadingReset";

function bylineTitleElement(byline) {
  const head = byline.previousElementSibling;
  if (head && head.matches(LOCKUP_HEADING)) return head;
  const row = byline.closest(SUBS_ROW_TAGS);
  return row && playlistVideoTitleElementFor(row);
}

function bylineTitle(el) {
  const title = playlistVideoTitleOf(el);
  return title && clipText(title, OVF_TITLE_MAX);
}

function titleOvfButton(btn, title, saved) {
  ovfTitles.set(btn, title);
  nameOvfButton(btn, saved);
}

function applySavedState(row, vid) {
  const saved = !!vid && savedIndex().has(vid);
  if (saved) {
    if (savedMissing().has(vid)) fillSavedRecord(vid, savedRowInfo(row));
    subsSavedMarked = true;
  }
  if (saved === row.hasAttribute(SAVED_ROW_ATTR)) return;
  markRow(row, SAVED_ROW_ATTR, saved && "1");
  const btn = row.querySelector(".ytr-ovf-btn");
  if (btn) nameOvfButton(btn, saved);
}

function refreshSubsSaved(browse) {
  browse = browse || subsBrowse();
  if (!browseLive(browse, SUBS_PATH)) return;
  const index = savedIndex();
  const missing = savedMissing();
  if (subsSavedFor[0] === browse && subsSavedFor[1] === index && subsSavedFor[2] === missing) return;
  subsSavedFor = [browse, index, missing];
  if (!index.size && !subsSavedMarked) return;
  if (!index.size) subsSavedMarked = false;
  for (const row of browse.querySelectorAll("[data-ytr-vid]"))
    applySavedState(row, row.getAttribute("data-ytr-vid"));
}

function savedRowInfo(row) {
  return {
    title: playlistVideoTitleOf(playlistVideoTitleElementFor(row)) || "",
    by: subsRowChannelName(row),
  };
}

function toggleSavedFromRow(topicId, vid, on, row, btn, topicName) {
  if (!vid) return;
  if (!on) {
    saveVideoToTopic(topicId, vid, { info: savedRowInfo(row) }, (outcome, name, count) => {
      if (outcome === "saved") showSavedToast(["Saved to ", { user: name }], { anchor: btn });
      else if (outcome === "full") showSavedToast(savedFullParts(name, count), { anchor: btn });
      else if (outcome === "gone")
        showSavedToast(savedGoneParts(name || topicName, false), { anchor: btn });
    });
    return;
  }
  removeVideoFromTopic(topicId, vid, (outcome, res) => {
    if (outcome === "absent" && !savedToastUndoable())
      showSavedToast(["Removed from ", { user: res.name }], { anchor: btn });
    if (outcome !== "removed") return;
    const opts = { at: res.at, record: res.record, restore: true };
    showSavedToast(["Removed from ", { user: res.name }], {
      anchor: btn,
      undo: () =>
        saveVideoToTopic(topicId, vid, opts, (again, name) => {
          if (again === "saved") showSavedToast(["Saved to ", { user: name }], { anchor: btn });
          else if (again === "gone")
            showSavedToast(savedGoneParts(name || res.name, true), { anchor: btn });
        }),
    });
  });
}

function markCurrentWatchRead() {
  if (!reworkEnabled) return;
  if (!ctxAlive()) return;
  const vid = currentWatchVideoId();
  if (!vid || readCache[vid]) return;
  readCache = Object.assign({}, readCache, { [vid]: Date.now() });
  writeLocal(READ_KEY, (read) => {
    if (read[vid]) return false;
    read[vid] = Date.now();
    const ids = Object.keys(read);
    if (ids.length > READ_CAP) {
      ids.sort((a, b) => read[a] - read[b]);
      for (let i = 0; i < ids.length - READ_CAP; i++) delete read[ids[i]];
    }
    return true;
  });
}

window.addEventListener("popstate", markCurrentWatchRead);
window.addEventListener("yt-navigate-finish", markCurrentWatchRead);

function savedWatchInfo(vid) {
  for (const meta of document.querySelectorAll("ytd-watch-flexy:not([hidden]) ytd-watch-metadata")) {
    if (meta.getAttribute("video-id") !== vid) continue;
    const title = playlistVideoTitleOf(meta.querySelector("#title h1"));
    if (!title) return null;
    const owner = meta.querySelector("#owner ytd-channel-name a");
    return { title, by: owner ? owner.textContent.replace(/\s+/g, " ").trim() : "" };
  }
  return null;
}

const fillSavedFromWatch = makeBoundedRetry(
  () => {
    if (!reworkEnabled || !ctxAlive()) return true;
    const vid = currentWatchVideoId();
    if (!vid || !savedMissing().has(vid)) return true;
    const info = savedWatchInfo(vid);
    if (!info) return false;
    fillSavedRecord(vid, info);
    return true;
  },
  500,
  10000
);

window.addEventListener("popstate", fillSavedFromWatch);
window.addEventListener("yt-navigate-finish", fillSavedFromWatch);

const FOCUS_STRIP_ID = "yt-rework-focus-strip";

const SPEED_BAR_ID = "yt-rework-speed-bar";
const SPEED_MIN = 0.25;
const SPEED_MAX = 4;
const SPEED_STEPS = [0.25, 0.5, 1];
const DEFAULT_SPEED_STEP = 0.25;
const SPEED_WINDOW_MS = 2500;
const SPEED_LOAD_MS = 800;
const SPEED_MAX_REAPPLIES = 6;
const DEFAULT_SPEED_KEY_DOWN = "[";
const DEFAULT_SPEED_KEY_UP = "]";

let speedStep = DEFAULT_SPEED_STEP;
let speedKeyDown = DEFAULT_SPEED_KEY_DOWN;
let speedKeyUp = DEFAULT_SPEED_KEY_UP;
let speedTarget = 1;
let speedOwned = false;
let speedChosen = false;
let speedSelfValue = null;
let speedSelfTimer = 0;
let speedLoadUntil = 0;
let speedReapplies = 0;
let speedVid = null;
let speedArmed = false;

function readSpeedStep(settings) {
  const n = settings && Number(settings.speedStep);
  return SPEED_STEPS.indexOf(n) >= 0 ? n : DEFAULT_SPEED_STEP;
}

function isBindableKey(key) {
  if (typeof key !== "string" || key.length < 1 || key.length > 20) return false;
  if (key === "Tab" || key === "Enter") return false;
  return !/^F([1-9]|1[0-9]|2[0-4])$/.test(key);
}

function readSpeedKey(settings, field, fallback) {
  const k = settings && settings[field];
  return isBindableKey(k) ? k : fallback;
}

function syncSpeedKeys(settings) {
  speedKeyUp = readSpeedKey(settings, "speedKeyUp", DEFAULT_SPEED_KEY_UP);
  speedKeyDown = readSpeedKey(settings, "speedKeyDown", DEFAULT_SPEED_KEY_DOWN);
  if (speedKeyDown === speedKeyUp) speedKeyDown = DEFAULT_SPEED_KEY_DOWN;
  if (speedKeyDown === speedKeyUp) speedKeyDown = null;
}

function clampSpeed(rate) {
  const n = Number(rate);
  if (!isFinite(n)) return 1;
  return Math.min(SPEED_MAX, Math.max(SPEED_MIN, Math.round(n * 100) / 100));
}

let upNextOpen = false;
let upNextVid = null;

function roomVideoEl() {
  return (
    document.querySelector("#movie_player video.html5-main-video") ||
    document.querySelector("#movie_player video")
  );
}

function currentWatchVideoId() {
  if (location.pathname !== "/watch") return null;
  try {
    return new URL(location.href).searchParams.get("v");
  } catch (_) {
    return null;
  }
}

function resolveCourseContext() {
  if (location.pathname !== "/watch") return null;
  const vid = currentWatchVideoId();
  const list = currentListId();

  if (list) {
    const t = topicsCache.find(
      (topic) =>
        Array.isArray(topic.playlists) &&
        topic.playlists.some((pl) => pl.id === list)
    );
    if (t) return { topic: t, listId: list };
  }

  if (vid) {
    for (let i = 0; i < topicsCache.length; i++) {
      const topic = topicsCache[i];
      const pls = Array.isArray(topic.playlists) ? topic.playlists : [];
      for (let j = 0; j < pls.length; j++) {
        const rec = progressCache[pls[j].id];
        const vids = rec && Array.isArray(rec.videos) ? rec.videos : [];
        if (vids.some((v) => v.id === vid)) {
          return { topic, listId: pls[j].id };
        }
      }
    }
  }
  return null;
}

let courseRowsFor = [];
let courseRowsKnown = [];

function courseRows(ctx) {
  if (courseRowsFor[0] === ctx.topic && courseRowsFor[1] === progressCache) return courseRowsKnown;
  courseRowsFor = [ctx.topic, progressCache];
  courseRowsKnown = [];
  for (const pl of Array.isArray(ctx.topic.playlists) ? ctx.topic.playlists : [])
    for (const v of lecturesOf(pl)) if (v.title) courseRowsKnown.push({ video: v, listId: pl.id });
  return courseRowsKnown;
}

let courseIndexFor = [];
let courseIndexKnown = -1;

function courseIndexOf(rows) {
  const cur = currentWatchVideoId();
  if (!cur) return -1;
  const list = currentListId();
  const inputs = [rows, cur, list];
  if (inputs.every((v, i) => v === courseIndexFor[i])) return courseIndexKnown;
  courseIndexFor = inputs;
  courseIndexKnown = list ? rows.findIndex((r) => r.video.id === cur && r.listId === list) : -1;
  if (courseIndexKnown < 0) courseIndexKnown = rows.findIndex((r) => r.video.id === cur);
  return courseIndexKnown;
}

function courseSpot(ctx) {
  const rows = courseRows(ctx);
  const i = courseIndexOf(rows);
  const at = (n) =>
    i >= 0 && rows[n] ? { videoId: rows[n].video.id, listId: rows[n].listId } : null;
  return { rows, i, prev: at(i - 1), next: at(i + 1) };
}

let roomActive = false;

function syncRoomActive() {
  const next = reworkEnabled && togglesCache.hideWatchSuggestions !== false;
  if (next === roomActive) return;
  roomActive = next;
  document.documentElement.toggleAttribute("data-ytr-room", roomActive);
  if (location.pathname === "/watch") window.dispatchEvent(new Event("resize"));
}

let roomColumnObserver = null;
let roomColumnEl = null;
let roomColumnWidth = 0;
let roomNudgeTimer = 0;

function trackRoomColumn() {
  const el = roomActive && location.pathname === "/watch"
    ? document.querySelector("ytd-watch-flexy > #columns > #primary")
    : null;
  if (el === roomColumnEl) return;
  if (roomColumnObserver) roomColumnObserver.disconnect();
  roomColumnEl = el;
  roomColumnWidth = 0;
  if (!el) return;
  if (!roomColumnObserver) {
    roomColumnObserver = new ResizeObserver((entries) => {
      const w = Math.round(entries[entries.length - 1].contentRect.width);
      if (roomColumnWidth && w && w !== roomColumnWidth) {
        clearTimeout(roomNudgeTimer);
        roomNudgeTimer = setTimeout(() => window.dispatchEvent(new Event("resize")), 100);
      }
      roomColumnWidth = w;
    });
  }
  roomColumnObserver.observe(el);
}

function speedLabel(rate) {
  return clampSpeed(rate).toFixed(2) + "×";
}

function speedControlOn() {
  return (
    reworkEnabled &&
    togglesCache.speedButtons !== false &&
    location.pathname === "/watch"
  );
}

function applySpeed(rate) {
  const v = roomVideoEl();
  if (!v) return false;
  if (Math.abs(v.playbackRate - rate) < 1e-6) return true;
  if (speedAdShowing()) return false;
  speedSelfValue = rate;
  clearTimeout(speedSelfTimer);
  speedSelfTimer = setTimeout(() => {
    speedSelfValue = null;
  }, 600);
  try {
    v.playbackRate = rate;
  } catch (_) {
    speedSelfValue = null;
    return false;
  }
  return true;
}

function applySpeedTarget() {
  const v = roomVideoEl();
  if (!v) return false;
  const moved = Math.abs(v.playbackRate - speedTarget) >= 1e-6;
  const ok = applySpeed(speedTarget);
  if (ok && moved && speedTarget !== 1) speedOwned = true;
  return ok;
}

function renderSpeedReadouts() {
  document.querySelectorAll(".ytr-speed").forEach(paintSpeedGroup);
}

const SPEED_TITLES = { down: "Slower", reset: "Back to normal speed", up: "Faster" };

function paintSpeedGroup(g) {
  const label = speedLabel(speedTarget);
  const ad = speedAdShowing();
  g.classList.toggle("is-ad", ad);
  g.querySelectorAll("[data-speed-action]").forEach((b) => {
    if (!ad) b.removeAttribute("aria-disabled");
    else if (b.getAttribute("aria-disabled") !== "true")
      b.setAttribute("aria-disabled", "true");
    const title = ad
      ? "Speed returns after the ad"
      : SPEED_TITLES[b.getAttribute("data-speed-action")];
    if (b.title !== title) b.title = title;
  });
  const now = g.querySelector(".ytr-speed-now");
  if (!now) return;
  if (now.textContent !== label) now.textContent = label;
  const aria = label + (ad ? ", returns after the ad" : ", click for normal speed");
  if (now.getAttribute("aria-label") !== aria) now.setAttribute("aria-label", aria);
}

function openSpeedWindow(ms) {
  const until = Date.now() + ms;
  if (until > speedLoadUntil) speedLoadUntil = until;
  speedReapplies = 0;
}

function setSpeed(rate) {
  speedTarget = clampSpeed(rate);
  speedChosen = true;
  speedReapplies = 0;
  if (!applySpeedTarget()) {
    openSpeedWindow(SPEED_WINDOW_MS);
    roomTickWithRetry();
  } else {
    openSpeedWindow(SPEED_LOAD_MS);
  }
  renderSpeedReadouts();
}

function onSpeedRateChange(e) {
  const v = e.target;
  if (!v || v !== roomVideoEl()) return;
  const r = v.playbackRate;
  if (speedSelfValue !== null && Math.abs(r - speedSelfValue) < 1e-6) {
    speedSelfValue = null;
    clearTimeout(speedSelfTimer);
    renderSpeedReadouts();
    return;
  }
  if (!speedControlOn()) return;
  if (speedAdShowing()) return;
  if (Math.abs(r - speedTarget) < 1e-6) {
    renderSpeedReadouts();
    return;
  }
  if (
    speedChosen &&
    Date.now() < speedLoadUntil &&
    speedReapplies < SPEED_MAX_REAPPLIES
  ) {
    speedReapplies++;
    applySpeedTarget();
    return;
  }
  speedTarget = clampSpeed(r);
  speedOwned = false;
  speedChosen = false;
  renderSpeedReadouts();
}

document.addEventListener("ratechange", onSpeedRateChange, true);

function onSpeedMediaLoad(e) {
  if (!e.target || e.target !== roomVideoEl()) return;
  watchSpeedAds();
  if (!speedControlOn()) return;
  if (!speedChosen) return;
  if (speedAdShowing()) return;
  openSpeedWindow(SPEED_LOAD_MS);
  applySpeedTarget();
}
document.addEventListener("loadeddata", onSpeedMediaLoad, true);
document.addEventListener("canplay", onSpeedMediaLoad, true);

function disarmSpeed(hard) {
  let settled = true;
  if (speedOwned) {
    if (applySpeed(1)) speedOwned = false;
    else settled = false;
  }
  speedLoadUntil = 0;
  speedReapplies = 0;
  speedVid = null;
  if (hard) {
    speedTarget = 1;
    speedChosen = false;
  }
  return settled;
}

let speedAdPlayer = null;
let speedAdObserver = null;
let speedAdOn = false;

function speedAdShowing() {
  const mp = document.getElementById("movie_player");
  return !!(mp && mp.classList.contains("ad-showing"));
}

function watchSpeedAds() {
  const mp = speedArmed ? document.getElementById("movie_player") : null;
  if (mp === speedAdPlayer) return;
  if (speedAdObserver) speedAdObserver.disconnect();
  speedAdPlayer = mp;
  speedAdOn = speedAdShowing();
  if (!mp) return;
  if (!speedAdObserver) speedAdObserver = new MutationObserver(onSpeedAdFlip);
  speedAdObserver.observe(mp, { attributes: true, attributeFilter: ["class"] });
}

function onSpeedAdFlip() {
  const ad = speedAdShowing();
  if (ad === speedAdOn) return;
  speedAdOn = ad;
  const v = roomVideoEl();
  if (ad) {
    if (
      v &&
      speedOwned &&
      speedTarget !== 1 &&
      Math.abs(v.playbackRate - speedTarget) < 1e-6
    ) {
      v.playbackRate = 1;
    }
  } else if (!speedControlOn()) {
    roomTickWithRetry();
  } else if (speedChosen) {
    openSpeedWindow(SPEED_LOAD_MS);
    applySpeedTarget();
  } else if (v) {
    speedTarget = clampSpeed(v.playbackRate);
  }
  renderSpeedReadouts();
}

function makeSpeedGroup() {
  const g = makeEl("div", { className: "ytr-speed" });
  g.append(
    makeEl("button", {
      className: "ytr-speed-btn",
      text: "−",
      attrs: {
        type: "button",
        "data-speed-action": "down",
        "aria-label": "Slower",
      },
    })
  );
  g.append(
    makeEl("button", {
      className: "ytr-speed-now",
      attrs: { type: "button", "data-speed-action": "reset" },
    })
  );
  g.append(
    makeEl("button", {
      className: "ytr-speed-btn",
      text: "+",
      attrs: {
        type: "button",
        "data-speed-action": "up",
        "aria-label": "Faster",
      },
    })
  );
  paintSpeedGroup(g);
  return g;
}

function handleSpeedClick(e) {
  const t = e.target;
  if (!t || !t.closest) return false;
  const btn = t.closest("[data-speed-action]");
  if (!btn) return false;
  e.preventDefault();
  e.stopPropagation();
  if (orphaned()) return true;
  if (speedAdShowing()) return true;
  const act = btn.getAttribute("data-speed-action");
  if (act === "reset") setSpeed(1);
  else setSpeed(speedTarget + (act === "up" ? speedStep : -speedStep));
  return true;
}

function onSpeedClick(e) {
  handleSpeedClick(e);
}

function isSpeedTypingTarget(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  return !!(
    el.closest && el.closest("input, textarea, select, [contenteditable]")
  );
}

function speedKeyModifiersOk(e) {
  if (e.metaKey) return false;
  const altGraph =
    typeof e.getModifierState === "function" && e.getModifierState("AltGraph");
  if (altGraph) return true;
  if (e.ctrlKey) return false;
  if (!e.altKey) return true;
  const platform =
    (navigator.userAgentData && navigator.userAgentData.platform) ||
    navigator.platform ||
    "";
  return /mac/i.test(platform) && typeof e.key === "string" && e.key.length === 1;
}

function onSpeedKeyDown(e) {
  if (!e || !speedKeyModifiersOk(e)) return;
  if (e.isComposing || e.keyCode === 229) return;
  const up = e.key === speedKeyUp;
  const down = e.key === speedKeyDown;
  if (!up && !down) return;
  if (!speedControlOn()) return;
  if (speedAdShowing()) return;
  const path = typeof e.composedPath === "function" ? e.composedPath() : null;
  const src = (path && path[0]) || e.target;
  if (isSpeedTypingTarget(src) || isSpeedTypingTarget(document.activeElement))
    return;
  if (orphaned()) return;
  e.preventDefault();
  e.stopPropagation();
  setSpeed(speedTarget + (up ? speedStep : -speedStep));
}
document.addEventListener("keydown", onSpeedKeyDown, true);

function mountSpeedBar() {
  if (document.getElementById(SPEED_BAR_ID)) return true;
  const host = focusStripMountTarget();
  if (!host) return false;
  const bar = makeEl("div");
  bar.id = SPEED_BAR_ID;
  bar.addEventListener("click", onSpeedClick, true);
  bar.append(makeSpeedGroup());
  host.insertBefore(bar, host.firstChild);
  return true;
}

function removeSpeedBar() {
  const el = document.getElementById(SPEED_BAR_ID);
  if (el) el.remove();
}

function removeFocusStrip() {
  watchFocusStrip(null);
  const el = document.getElementById(FOCUS_STRIP_ID);
  if (el) el.remove();
  focusStripDrawn = { el: null, sig: "" };
  upNextOpen = false;
  upNextVid = null;
}

function focusStripMountTarget() {
  return (
    document.querySelector("ytd-watch-flexy #below") ||
    document.querySelector("#below") ||
    null
  );
}

function mountFocusStrip() {
  const have = document.getElementById(FOCUS_STRIP_ID);
  if (have) {
    watchFocusStrip(have);
    return true;
  }
  const host = focusStripMountTarget();
  if (!host) return false;
  const strip = document.createElement("div");
  strip.id = FOCUS_STRIP_ID;
  strip.addEventListener("click", onRoomClick, true);
  host.insertBefore(strip, host.firstChild);
  watchFocusStrip(strip);
  return true;
}

let focusStripWatched = null;
const focusStripWatch = new ResizeObserver(() => {
  if (focusStripWatched && !focusStripWatched.isConnected) roomTickWithRetry();
});

function watchFocusStrip(el) {
  if (el === focusStripWatched) return;
  focusStripWatch.disconnect();
  focusStripWatched = el;
  if (el) focusStripWatch.observe(el);
}

let focusStripDrawn = { el: null, sig: "" };

function renderFocusStrip(ctx) {
  const strip = document.getElementById(FOCUS_STRIP_ID);
  if (!strip || !ctx) return;
  const { rows, i, prev, next } = courseSpot(ctx);
  const where = i < 0 ? null : { n: i + 1, total: rows.length };
  const upcoming = i < 0 ? [] : rows.slice(i + 1);
  const sig = JSON.stringify([
    currentWatchVideoId(),
    ctx.listId,
    ctx.topic.id,
    topicDisplayName(ctx.topic),
    where,
    prev,
    next,
    togglesCache.speedButtons !== false,
    upNextOpen,
    upNextOpen
      ? upcoming.map((u) => [
          u.listId,
          u.video.id,
          u.video.title,
          u.video.duration,
          isLectureComplete(u.video),
          u.video.ratio > 0,
        ])
      : upcoming.length > 0,
  ]);
  if (focusStripDrawn.el === strip && focusStripDrawn.sig === sig) return;
  focusStripDrawn = { el: strip, sig };
  strip.dataset.topicId = ctx.topic.id;

  const focused = strip.contains(document.activeElement)
    ? document.activeElement.getAttribute("data-room-action")
    : null;
  while (strip.firstChild) strip.removeChild(strip.firstChild);

  const row = makeEl("div", { className: "ytr-fs-row" });

  const left = makeEl("div", { className: "ytr-fs-left" });
  const back = makeEl("a", {
    className: "ytr-fs-back",
    text: "‹ Back to ",
    attrs: { "data-room-back": "1" },
  });
  back.append(
    makeEl("span", {
      className: "ytr-fs-back-name",
      text: topicDisplayName(ctx.topic),
    })
  );
  back.href = "/";
  left.append(back);
  if (where) {
    left.append(
      makeEl("span", {
        className: "ytr-fs-where",
        text: "Lecture " + where.n + " of " + where.total,
      })
    );
  }
  row.append(left);

  const right = makeEl("div", { className: "ytr-fs-right" });
  if (togglesCache.speedButtons !== false) right.append(makeSpeedGroup());
  if (upcoming.length > 0) {
    right.append(
      makeEl("button", {
        className: "ytr-pill" + (upNextOpen ? " is-open" : ""),
        text: "Up next ▾",
        attrs: {
          type: "button",
          "data-room-action": "upnext",
          "aria-expanded": upNextOpen ? "true" : "false",
          title: "Show the coming lectures",
        },
      })
    );
  }
  if (prev) {
    const prevLink = makeEl("a", {
      className: "ytr-pill",
      text: "← Previous lecture",
      attrs: { title: "Go to the previous lecture in course order" },
    });
    prevLink.href = resumeUrl(prev);
    right.append(prevLink);
  }
  if (next) {
    const go = makeEl("a", {
      className: "ytr-pill ytr-pill-next",
      text: "Next lecture →",
      attrs: { title: "Go to the next lecture in course order" },
    });
    go.href = resumeUrl(next);
    right.append(go);
  }
  row.append(right);
  strip.append(row);

  if (upNextOpen && upcoming.length > 0) {
    const list = makeEl("div", { className: "ytr-fs-upnext" });
    upcoming.forEach((u) =>
      list.append(renderLecture(u.video, u.listId, { static: true }))
    );
    strip.append(list);
  }
  if (focused) {
    const again = strip.querySelector('[data-room-action="' + focused + '"]');
    if (again) again.focus({ preventScroll: true });
  }
}

function onRoomClick(e) {
  const t = e.target;
  if (!t || !t.closest) return;

  if (handleSpeedClick(e)) return;

  const link = t.closest("a[href]");
  if (link) {
    const navigates = followInApp(e, link) !== false;
    if (
      navigates &&
      link.hasAttribute("data-room-back") &&
      isSameTabActivation(e, link) &&
      togglesCache.replaceHome !== false
    ) {
      const strip = document.getElementById(FOCUS_STRIP_ID);
      armOpenCourseHint(strip && strip.dataset.topicId);
    }
    return;
  }

  const up = t.closest('[data-room-action="upnext"]');
  if (up) {
    e.preventDefault();
    e.stopPropagation();
    if (orphaned()) return;
    upNextOpen = !upNextOpen;
    const ctx = resolveCourseContext();
    if (ctx) renderFocusStrip(ctx);
    const list = upNextOpen && document.querySelector("#" + FOCUS_STRIP_ID + " .ytr-fs-upnext");
    if (list) list.scrollIntoView({ block: "nearest" });
    return;
  }

}

function roomTick() {
  if (!reworkEnabled) {
    syncRoomActive();
    trackRoomColumn();
    removeFocusStrip();
    removeSpeedBar();
    if (speedArmed && disarmSpeed(true)) speedArmed = false;
    if (!speedArmed) {
      speedTarget = 1;
      speedChosen = false;
    }
    return !speedArmed;
  }
  const onWatch = location.pathname === "/watch";
  syncRoomActive();
  trackRoomColumn();
  const speedOn = togglesCache.speedButtons !== false;
  if (!onWatch || !speedOn) {
    if (!onWatch) removeFocusStrip();
    removeSpeedBar();
    if (speedArmed && disarmSpeed(!speedOn)) speedArmed = false;
    if (!speedOn && !speedArmed) {
      speedTarget = 1;
      speedChosen = false;
    }
    if (!onWatch) return !speedArmed;
  }

  const vid = currentWatchVideoId();
  if (speedOn) {
    if (!speedArmed || vid !== speedVid) {
      speedArmed = true;
      speedVid = vid;
      openSpeedWindow(SPEED_WINDOW_MS);
      if (!speedChosen && !speedAdShowing()) {
        const v = roomVideoEl();
        if (v) speedTarget = clampSpeed(v.playbackRate);
      }
    }
    if (speedChosen && Date.now() < speedLoadUntil) applySpeedTarget();
  }

  const ctx = resolveCourseContext();
  if (!ctx) {
    removeFocusStrip();
    if (!speedOn) return !roomActive || !!roomColumnEl;
    if (!mountSpeedBar()) return false;
    renderSpeedReadouts();
    return Date.now() >= speedLoadUntil;
  }
  removeSpeedBar();
  if (vid !== upNextVid) {
    upNextVid = vid;
    upNextOpen = false;
  }
  if (!mountFocusStrip()) return false;
  const drawn = focusStripDrawn;
  renderFocusStrip(ctx);
  renderSpeedReadouts();
  const settled =
    focusStripDrawn === drawn &&
    (!roomActive || !!roomColumnEl) &&
    (!speedOn || !speedChosen || Date.now() >= speedLoadUntil);
  return settled ? "idle" : false;
}

const roomTickWithRetry = makeBoundedRetry(
  () => {
    const settled = roomTick();
    watchSpeedAds();
    return settled;
  },
  300,
  4000,
  3
);

window.addEventListener("popstate", roomTickWithRetry);
window.addEventListener("yt-navigate-finish", roomTickWithRetry);

const AUTONAV_CANCEL_SELECTORS = [
  ".ytp-autonav-endscreen-upnext-cancel-button",
  ".ytp-autonav-endscreen-cancel-button",
  ".ytp-upnext-cancel",
];

const CANCEL_AUTONAV_INTERVAL = 250;
const CANCEL_AUTONAV_DURATION = 3000;
const CANCEL_AUTONAV_MAX_TICKS =
  Math.floor(CANCEL_AUTONAV_DURATION / CANCEL_AUTONAV_INTERVAL) + 1;
let cancelAutonavAttempts = 0;

function autonavCancelArmed() {
  return (
    reworkEnabled &&
    togglesCache.hideEndCards !== false &&
    location.pathname === "/watch"
  );
}

function cancelAutonavTick() {
  if (!autonavCancelArmed()) return true;
  cancelAutonavAttempts++;
  const player = document.getElementById("movie_player") || document;
  for (const sel of AUTONAV_CANCEL_SELECTORS) {
    const btn = player.querySelector(sel);
    if (btn) {
      btn.click();
      return true;
    }
  }
  const isFinalTick = cancelAutonavAttempts >= CANCEL_AUTONAV_MAX_TICKS;
  const inEndedMode = player.classList && player.classList.contains("ended-mode");
  if (isFinalTick && inEndedMode) {
    const toggle = document.querySelector(
      '.ytp-autonav-toggle-button[aria-checked="true"]'
    );
    if (toggle) {
      toggle.click();
      return true;
    }
  }
  return false;
}

const cancelAutonavWithRetry = makeBoundedRetry(
  cancelAutonavTick,
  CANCEL_AUTONAV_INTERVAL,
  CANCEL_AUTONAV_DURATION
);

document.addEventListener(
  "ended",
  (ev) => {
    const t = ev.target;
    if (!t || t.tagName !== "VIDEO") return;
    if (!autonavCancelArmed()) return;
    cancelAutonavAttempts = 0;
    cancelAutonavWithRetry();
  },
  true
);

const COURSE_END_MS = 3000;
const COURSE_HOP_MS = 1200;
let lectureEnd = null;

function lectureEndOf() {
  if (!reworkEnabled || !ctxAlive()) return null;
  const ctx = resolveCourseContext();
  if (!ctx || ctx.listId !== currentListId()) return null;
  if (!listSortOf(ctx.topic.playlists.find((pl) => pl.id === ctx.listId))) return null;
  const { i, next } = courseSpot(ctx);
  return i < 0 ? null : { from: currentWatchVideoId(), next, at: Date.now() };
}

function forgetLectureEnd() {
  lectureEnd = null;
  window.removeEventListener("yt-navigate", steerAutoplay, true);
  window.removeEventListener("pointerdown", forgetLectureEnd, true);
  window.removeEventListener("keydown", forgetLectureEnd, true);
}

function steerAutoplay(e) {
  const end = lectureEnd;
  forgetLectureEnd();
  if (!end || Date.now() - end.at > COURSE_END_MS || currentWatchVideoId() !== end.from) return;
  e.stopImmediatePropagation();
  if (end.next) setTimeout(() => playAfterLecture(end), 0);
}

function playAfterLecture(end) {
  if (currentWatchVideoId() !== end.from) return;
  const url = new URL(resumeUrl(end.next));
  if (!hopInApp(url)) location.assign(url.href);
}

function playIfLeftEnded(end) {
  if (lectureEnd !== end || speedAdShowing()) return;
  const player = document.getElementById("movie_player");
  if (!player || !player.classList.contains("ended-mode")) return;
  forgetLectureEnd();
  playAfterLecture(end);
}

document.addEventListener(
  "ended",
  (e) => {
    if (!e.target || e.target.tagName !== "VIDEO" || !e.target.closest("#movie_player")) return;
    forgetLectureEnd();
    const end = (lectureEnd = lectureEndOf());
    if (!end) return;
    if (end.next) setTimeout(() => playIfLeftEnded(end), COURSE_HOP_MS);
    window.addEventListener("yt-navigate", steerAutoplay, true);
    window.addEventListener("pointerdown", forgetLectureEnd, true);
    window.addEventListener("keydown", forgetLectureEnd, true);
  },
  true
);

const ARCHIVED_KEY = "archived";

let archivedCache = {};

const ARCHIVE_FAILED_TEXT = "LearnTube couldn't archive that video. Please try again.";
const UNARCHIVE_FAILED_TEXT = "LearnTube couldn't bring that video back, so it stays archived.";
const ARCHIVED_TITLE_MAX = 40;

function archiveVideo(videoId, done) {
  if (!videoId || archivedCache[videoId]) return;
  const at = Date.now();
  archivedCache[videoId] = at;
  writeLocal(
    ARCHIVED_KEY,
    (archived) => {
      if (archived[videoId]) return false;
      archived[videoId] = at;
      return true;
    },
    (ok) => {
      if (!ok && archivedCache[videoId] === at) {
        delete archivedCache[videoId];
        refreshSubsRows();
        syncVipLoad();
      }
      done(ok);
    }
  );
  refreshSubsRows();
  syncVipLoad();
}

function unarchiveVideo(videoId, done) {
  const was = archivedCache[videoId];
  delete archivedCache[videoId];
  writeLocal(
    ARCHIVED_KEY,
    (archived) => {
      if (!archived[videoId]) return false;
      delete archived[videoId];
      return true;
    },
    (ok) => {
      if (!ok && was && !archivedCache[videoId]) {
        archivedCache[videoId] = was;
        refreshSubsRows();
        syncVipLoad();
      }
      done(ok);
    }
  );
  refreshSubsRows();
  syncVipLoad();
}

function shownEl(el) {
  return el && el.isConnected && el.getClientRects().length > 0 ? el : null;
}

function shownOvfButton(row) {
  return row && row.isConnected ? shownEl(row.querySelector(".ytr-ovf-btn")) : null;
}

function rowsOfVideo(browse, videoId) {
  return Array.prototype.filter.call(
    browse.querySelectorAll("[data-ytr-vid]"),
    (row) => row.getAttribute("data-ytr-vid") === videoId
  );
}

function archivedParts(title) {
  return title ? ["Archived “", { user: clipText(title, ARCHIVED_TITLE_MAX) }, "”"] : ["Archived."];
}

function archiveFromRow(videoId, row, btn, byKey) {
  const title = row ? playlistVideoTitleOf(playlistVideoTitleElementFor(row)) || "" : "";
  let next = null;
  const archived = (ok) => {
    const browse = subsBrowse();
    if (!ok) {
      if (!ctxAlive()) return showUpdatedNotice();
      showSyncNotice(ARCHIVE_FAILED_TEXT);
      const back = shownOvfButton(row);
      if (back && next && document.activeElement === next) focusInView(back);
      return;
    }
    if (!browseLive(browse, SUBS_PATH)) return;
    showSavedToast(archivedParts(title), {
      anchor: shownEl(next) || (btn && ovfAfterArchive(browse, btn)),
      archive: true,
      undo: (back, e) => undoArchive(videoId, back, e),
    });
  };
  archiveVideo(videoId, archived);
  closeOverflowMenus();
  next = btn ? ovfAfterArchive(subsBrowse(), btn) : null;
  if (byKey && next) next.focus({ preventScroll: true });
}

function undoArchive(videoId, back, e) {
  noteSubsTap(e);
  unarchiveVideo(videoId, (ok) => {
    if (ok) return;
    if (!ctxAlive()) return showUpdatedNotice();
    showSyncNotice(UNARCHIVE_FAILED_TEXT);
  });
  const browse = subsBrowse();
  if (!browseLive(browse, SUBS_PATH)) return;
  let target = null;
  for (const row of rowsOfVideo(browse, videoId)) if ((target = shownOvfButton(row))) break;
  target = target || shownEl(back);
  if (target) focusInView(target);
}

function dropArchiveToast() {
  if (savedToast && savedToast.archive) removeSavedToast();
}

function keepInboxToast(browse) {
  const t = savedToast;
  if (!t || t.library || !t.anchor) return;
  if (t.el.isConnected && shownEl(t.anchor)) return;
  browse = browse || subsBrowse();
  if (!browseLive(browse, SUBS_PATH)) return;
  const row = t.row && browse.contains(t.row) ? t.row : null;
  const anchor = shownOvfButton(row) || (row && ovfAfterArchive(browse, row));
  const hadFocus = t.el.contains(document.activeElement);
  if (!anchor && t.el.parentElement !== document.body) document.body.appendChild(t.el);
  placeSavedToast(anchor);
  t.row = t.anchor && t.anchor.closest("[data-ytr-vid]");
  const undo = hadFocus && t.el.querySelector("button");
  if (undo) undo.focus({ preventScroll: true });
}

let subsTap = null;

function noteSubsTap(e) {
  subsTap = e && e.detail ? { x: e.clientX, y: e.clientY, at: e.timeStamp } : null;
}

function subsTapRepeated(e) {
  const tap = subsTap;
  return (
    !!tap &&
    e.detail > 0 &&
    e.timeStamp - tap.at < SAVED_RETAP_MS &&
    Math.abs(e.clientX - tap.x) <= SAVED_RETAP_PX &&
    Math.abs(e.clientY - tap.y) <= SAVED_RETAP_PX
  );
}

function onSubsMouseDown(e) {
  if (!subsTapRepeated(e)) return;
  e.preventDefault();
  e.stopPropagation();
}

let starsCache = {};
let starsSelfWrite = false;

function normalizeChannelKey(href) {
  if (!href) return null;
  if (/^\/@[\w.-]+$/.test(href)) return href.slice(1).toLowerCase();
  if (/^\/channel\/UC[\w-]+$/.test(href)) return href.slice(9);
  let path = href;
  try {
    path = new URL(href, location.origin).pathname;
  } catch (_) {
  }
  let m = path.match(/^\/(@[^/?#]+)/);
  if (m) return m[1].toLowerCase();
  m = path.match(/^\/channel\/(UC[\w-]+)/);
  if (m) return m[1];
  m = path.match(/^\/(?:c|user)\/([^/?#]+)/);
  if (m) return "c/" + m[1].toLowerCase();
  return null;
}

const CHANNEL_LINKS = 'a[href^="/@"], a[href*="/channel/"], a[href^="/c/"], a[href^="/user/"]';

function channelKeyOf(row, links) {
  let link = links[0];
  if (links.length > 1 && !link.getAttribute("href").startsWith("/@"))
    link =
      row.querySelector('a[href^="/@"]') ||
      row.querySelector('a[href*="/channel/"]') ||
      row.querySelector('a[href^="/c/"]') ||
      link;
  return link ? normalizeChannelKey(link.getAttribute("href")) : null;
}

function subsRowChannelKey(row) {
  return channelKeyOf(row, row.querySelectorAll(CHANNEL_LINKS));
}

function channelNameIn(links) {
  for (const link of links) {
    const name = link.textContent.trim();
    if (name) return name;
  }
  return "";
}

function subsRowChannelName(row) {
  return channelNameIn(row.querySelectorAll(CHANNEL_LINKS));
}

function subsRowByline(row) {
  return row.querySelector(".yt-lockup-metadata-view-model__metadata, .ytLockupMetadataViewModelMetadata");
}

const starRatings = new WeakMap();
const starsNearby = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) if (entry.isIntersecting) fillStars(entry.target);
  },
  { rootMargin: "100% 0px" }
);

function buildStarControl(chan, name) {
  if (!emptyStars) emptyStars = makeEl("span", { className: "ytr-stars", attrs: { role: "group" } });
  const stars = emptyStars.cloneNode(true);
  const rating = starsCache[chan] || 0;
  starRatings.set(stars, { chan, rating, named: !!name });
  stars.setAttribute("aria-label", starsLabel(name, rating));
  starsNearby.observe(stars);
  return stars;
}

let emptyStars = null;
const fiveStars = new Map();

function fillStars(stars) {
  starsNearby.unobserve(stars);
  if (stars.firstChild) return;
  const { rating } = starRatings.get(stars);
  if (!fiveStars.has(rating)) fiveStars.set(rating, buildFiveStars(rating));
  stars.append(fiveStars.get(rating).cloneNode(true));
}

function buildFiveStars(rating) {
  const five = document.createDocumentFragment();
  for (let i = 1; i <= 5; i++)
    five.append(
      makeEl("button", {
        className: "ytr-star",
        text: "★",
        attrs: {
          type: "button",
          "data-star": i,
          "aria-label": i + (i > 1 ? " stars" : " star"),
          "aria-pressed": "false",
        },
      })
    );
  paintStars(five, rating);
  return five;
}

function paintStars(stars, rating) {
  for (const b of stars.children) {
    const filled = Number(b.dataset.star) <= rating;
    b.classList.toggle("is-filled", filled);
    markRow(b, "aria-pressed", String(filled));
  }
}

function starsLabel(name, rating) {
  return (name ? "Rate " + name : "Rate this creator") + (rating ? ": " + rating + " of 5 stars" : ": not rated");
}

function drawSubsStars(stars, chan, name) {
  const rating = starsCache[chan] || 0;
  const was = starRatings.get(stars);
  if (was && was.named && was.chan === chan && was.rating === rating) return;
  starRatings.set(stars, { chan, rating, named: !!name });
  markRow(stars, "aria-label", starsLabel(name, rating));
  if (!was || was.rating !== rating) paintStars(stars, rating);
}

let ovfTemplate = null;

function buildOverflowControl(saved, title) {
  if (!ovfTemplate) {
    ovfTemplate = makeEl("span", { className: "ytr-ovf" });
    ovfTemplate.append(
      makeEl("button", {
        className: "ytr-ovf-btn",
        text: "···",
        attrs: { type: "button", "data-ovf-btn": "1", "aria-haspopup": "menu", "aria-expanded": "false" },
      })
    );
  }
  const wrap = ovfTemplate.cloneNode(true);
  ovfTitles.set(wrap.firstChild, title);
  wrap.firstChild.setAttribute("aria-label", ovfButtonName(title, saved));
  return wrap;
}

const OVF_MENU_ITEMS = '[role="menuitem"], [role="menuitemcheckbox"]';

function buildOverflowMenu(videoId, title) {
  const menu = document.createElement("div");
  menu.className = "ytr-ovf-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", ovfMenuName(title));

  const saveLabel = document.createElement("div");
  saveLabel.className = "ytr-ovf-section";
  saveLabel.setAttribute("role", "presentation");
  saveLabel.textContent = "Save to topic";
  menu.appendChild(saveLabel);

  if (!topicsCache.length) {
    const empty = document.createElement("div");
    empty.className = "ytr-ovf-empty";
    empty.setAttribute("role", "presentation");
    empty.textContent = "No topics yet";
    menu.appendChild(empty);
  } else {
    const savedIn = (videoId && savedIndex().get(videoId)) || [];
    topicsCache.forEach((t) => {
      const on = savedIn.indexOf(t.id) >= 0;
      const item = document.createElement("button");
      item.type = "button";
      item.className = "ytr-ovf-item ytr-ovf-topic";
      item.dataset.ovfSave = t.id;
      item.setAttribute("role", "menuitemcheckbox");
      item.setAttribute("aria-checked", on ? "true" : "false");
      const check = document.createElement("span");
      check.className = "ytr-ovf-check";
      check.setAttribute("aria-hidden", "true");
      check.textContent = on ? "✓" : "";
      const label = document.createElement("span");
      label.className = "ytr-ovf-name";
      label.textContent = topicDisplayName(t);
      item.append(check, label);
      menu.appendChild(item);
    });
  }

  const sep = document.createElement("div");
  sep.className = "ytr-ovf-sep";
  sep.setAttribute("role", "separator");
  menu.appendChild(sep);
  const arch = document.createElement("button");
  arch.type = "button";
  arch.className = "ytr-ovf-item ytr-ovf-archive";
  arch.dataset.ovfArchive = "1";
  arch.setAttribute("role", "menuitem");
  arch.textContent = "Archive";
  menu.appendChild(arch);

  return menu;
}

function openOverflowWrap() {
  return document.querySelector(".ytr-ovf.is-open");
}

function closeOverflowMenus() {
  document.removeEventListener("click", onOverflowOutside, true);
  document.removeEventListener("focusin", onOverflowFocusIn, true);
  document.removeEventListener("keydown", onOverflowKeydown, true);
  document.querySelectorAll(".ytr-ovf.is-open").forEach((w) => {
    w.classList.remove("is-open");
    const m = w.querySelector(".ytr-ovf-menu");
    if (m) m.remove();
    const btn = w.querySelector(".ytr-ovf-btn");
    if (btn) btn.setAttribute("aria-expanded", "false");
  });
}

function closeOverflowMenuIn(row) {
  const wrap = row.querySelector(".ytr-ovf.is-open");
  if (!wrap) return;
  const hadFocus = wrap.contains(document.activeElement);
  closeOverflowMenus();
  const btn = hadFocus && wrap.querySelector(".ytr-ovf-btn");
  if (btn) btn.focus({ preventScroll: true });
}

function openOverflowMenu(wrap, focusFirstItem) {
  if (savedToast && wrap.contains(savedToast.el)) removeSavedToast();
  const row = wrap.closest("[data-ytr-vid]");
  const btn = wrap.querySelector(".ytr-ovf-btn");
  if (btn && wrap.parentElement)
    titleOvfButton(btn, bylineTitle(bylineTitleElement(wrap.parentElement)), inSavedRow(btn));
  const title = btn ? ovfTitles.get(btn) : null;
  const menu = buildOverflowMenu(row && row.getAttribute("data-ytr-vid"), title);
  wrap.appendChild(menu);
  wrap.classList.add("is-open");
  if (btn) btn.setAttribute("aria-expanded", "true");
  document.addEventListener("click", onOverflowOutside, true);
  document.addEventListener("focusin", onOverflowFocusIn, true);
  document.addEventListener("keydown", onOverflowKeydown, true);
  const first = menu.querySelector(OVF_MENU_ITEMS);
  if (focusFirstItem && first) focusInView(first);
}

function onOverflowOutside(e) {
  const wrap = openOverflowWrap();
  if (!wrap || !wrap.contains(e.target)) closeOverflowMenus();
}

function onOverflowFocusIn(e) {
  const wrap = openOverflowWrap();
  if (!wrap || !wrap.contains(e.target)) closeOverflowMenus();
}

function onOverflowKeydown(e) {
  if (e.isComposing || e.keyCode === 229) return;
  const wrap = openOverflowWrap();
  if (!wrap || !wrap.getClientRects().length || !browseLive(subsBrowse(), SUBS_PATH))
    return closeOverflowMenus();
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    closeOverflowMenus();
    const btn = wrap.querySelector(".ytr-ovf-btn");
    if (btn) focusInView(btn);
    return;
  }
  if (!wrap.contains(e.target)) return;
  const items = Array.from(wrap.querySelectorAll(OVF_MENU_ITEMS));
  if (!items.length) return;
  const at = items.indexOf(e.target);
  let next;
  if (e.key === "ArrowDown") next = items[(at + 1) % items.length];
  else if (e.key === "ArrowUp") next = items[at <= 0 ? items.length - 1 : at - 1];
  else if (e.key === "Home") next = items[0];
  else if (e.key === "End") next = items[items.length - 1];
  else return;
  e.preventDefault();
  e.stopPropagation();
  focusInView(next);
}

function ovfAfterArchive(browse, from) {
  if (!browse) return null;
  const shown = Array.from(browse.querySelectorAll(".ytr-ovf-btn")).filter(
    (b) => b !== from && b.getClientRects().length > 0
  );
  const after = shown.find(
    (b) => from.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
  );
  return after || shown[shown.length - 1] || shownEl(document.getElementById("ytr-vip-toggle"));
}

let vipFilterOn = false;
let vipLoad = null;
const VIP_BUDGET = 300;
const VIP_HOLD = "data-ytr-vip-hold";
const VIP_STATUS_ID = "ytr-vip-status";
const VIP_NONE_TEXT = "No VIP creators yet. Give a creator 4 or 5 stars, and their new videos show here.";

function setVipFilter(on) {
  vipFilterOn = !!on && reworkEnabled;
  document.documentElement.toggleAttribute("data-ytr-vip", vipFilterOn);
  const toggle = document.getElementById("ytr-vip-toggle");
  if (toggle) toggle.setAttribute("aria-pressed", vipFilterOn ? "true" : "false");
  stopVipLoad();
  syncVipLoad();
}

function subsList(browse) {
  const list = browse.querySelector("ytd-rich-grid-renderer > #contents");
  if (list) return list;
  const cont = browse.querySelector(CONTINUATION);
  return cont && cont.parentElement;
}

function syncVipLoad(browse) {
  if (!vipFilterOn) return;
  browse = browse || subsBrowse();
  if (!browseLive(browse, SUBS_PATH)) return;
  let v = vipLoad;
  if (!v) {
    v = vipLoad = {
      list: null,
      rows: new MutationObserver(noteVipRows),
      added: 0,
      y: window.scrollY,
      paused: false,
      none: null,
      fill: null,
    };
    window.addEventListener("scroll", noteVipScroll, { passive: true });
  }
  const list = subsList(browse);
  if (list !== v.list) {
    v.rows.disconnect();
    v.list = list;
    if (list) v.rows.observe(list, { childList: true });
  }
  const none = !Object.keys(starsCache).some((k) => starsCache[k] >= 4);
  if (none !== v.none) {
    v.none = none;
    v.added = 0;
    v.paused = false;
  }
  const hold = v.none || v.paused;
  document.documentElement.toggleAttribute(VIP_HOLD, hold);
  if (hold) showVipStatus(browse, v);
  else removeVipStatus();
}

function noteVipRows(records) {
  const v = vipLoad;
  if (!v || v.none || v.paused) return;
  for (const record of records)
    for (const node of record.addedNodes)
      if (node.nodeType === 1 && node.matches(SUBS_ROW_TAGS)) v.added++;
  if (v.added < VIP_BUDGET) return;
  v.paused = true;
  document.documentElement.setAttribute(VIP_HOLD, "");
}

function noteVipScroll() {
  const v = vipLoad;
  if (!v) return;
  const y = window.scrollY;
  if (y > v.y && !v.paused) v.added = 0;
  v.y = y;
}

function loadMoreVip() {
  const v = vipLoad;
  if (!v) return;
  v.added = 0;
  v.paused = false;
  v.y = window.scrollY;
  syncVipLoad();
}

function stopVipLoad() {
  const v = vipLoad;
  if (!v) return;
  vipLoad = null;
  v.rows.disconnect();
  window.removeEventListener("scroll", noteVipScroll);
  document.documentElement.removeAttribute(VIP_HOLD);
  removeVipStatus();
}

function removeVipStatus() {
  const el = document.getElementById(VIP_STATUS_ID);
  if (el) el.remove();
  if (vipLoad) vipLoad.fill = null;
}

function showVipStatus(browse, v) {
  let el = document.getElementById(VIP_STATUS_ID);
  if (!el) {
    el = makeEl("div", { className: "ytr-status-line", attrs: { id: VIP_STATUS_ID, role: "status" } });
    const fill = (v.fill = {});
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (vipLoad !== v || v.fill !== fill) return;
        v.fill = null;
        drawVipStatus(subsBrowse(), v);
      })
    );
  }
  const grid = browse.querySelector("ytd-rich-grid-renderer");
  if (grid) {
    if (!el.isConnected || el.parentNode !== grid.parentNode) grid.after(el);
  } else if (!el.isConnected) subsHeaderMountTarget(browse).parent.appendChild(el);
  if (!v.fill) drawVipStatus(browse, v);
}

function vipRowShown(browse) {
  for (const row of browse.querySelectorAll('[data-ytr-star="4"], [data-ytr-star="5"]'))
    if (row.getClientRects().length) return true;
  return false;
}

function subsListLength(list) {
  let n = 0;
  if (list) for (const el of list.children) if (el.matches(SUBS_ROW_TAGS)) n++;
  return n;
}

function drawVipStatus(browse, v) {
  const el = document.getElementById(VIP_STATUS_ID);
  if (!el || !browse) return;
  let text = VIP_NONE_TEXT;
  let more = false;
  if (!v.none) {
    const n = subsListLength(subsList(browse)).toLocaleString("en");
    text = vipRowShown(browse)
      ? "Looked through the latest " + n + " videos."
      : "No VIP videos in the latest " + n + ".";
    more = !!browse.querySelector(CONTINUATION);
  }
  let note = el.querySelector(".ytr-vip-note");
  if (!note) {
    note = makeEl("span", { className: "ytr-vip-note" });
    el.prepend(note);
  }
  if (note.textContent !== text) note.textContent = text;
  const btn = el.querySelector(".ytr-vip-more");
  if (more && !btn) {
    el.appendChild(makeEl("button", { className: "ytr-vip-more", text: "Load more", attrs: { type: "button" } }));
  } else if (!more && btn) {
    const hadFocus = btn === document.activeElement;
    btn.remove();
    if (hadFocus) focusBeforeVipStatus(browse);
  }
}

function focusBeforeVipStatus(browse) {
  const btns = browse.querySelectorAll(".ytr-ovf-btn");
  for (let i = btns.length - 1; i >= 0; i--)
    if (btns[i].getClientRects().length) return focusInView(btns[i]);
  const toggle = document.getElementById("ytr-vip-toggle");
  if (toggle) focusInView(toggle);
}

const SHORTS_HOLD = "data-ytr-shorts-hold";
const SHORTS_STATUS_ID = "ytr-shorts-status";
const SHORTS_ONLY_TEXT =
  "Everything here is a Short, and Hide Shorts is on. Turn it off in the LearnTube popup to see them.";
const SHORTS_SETTLE_MS = 400;
const SHORTS_SKIP_PATHS = ["/", SUBS_PATH, "/watch", "/playlist"];
const SHORTS_LIST = "ytd-rich-grid-renderer > #contents, ytd-section-list-renderer > #contents";
const SHORTS_MARKS =
  'ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, ytd-reel-item-renderer, ytd-reel-shelf-renderer, ytm-reel-shelf-renderer, [is-shorts], a[href^="/shorts/"]';
let shortsWatch = null;
let shortsNavigating = false;
let shortsListening = false;

function shortsOnlyOn() {
  return reworkEnabled && togglesCache.hideShorts !== false;
}

function shortsOnlyWanted() {
  const p = location.pathname;
  return shortsOnlyOn() && !SHORTS_SKIP_PATHS.includes(p) && !isShortsPath(p);
}

function shortsOnlyList() {
  for (const page of document.querySelectorAll(onSearchRoute() ? "ytd-search" : "ytd-browse")) {
    const kind = page.getAttribute("page-subtype");
    if (page.hasAttribute("hidden") || kind === "home" || kind === "subscriptions") continue;
    const list = page.querySelector(SHORTS_LIST);
    if (list) return list;
  }
  return null;
}

const watchShortsOnlyWithRetry = makeBoundedRetry(
  () => {
    if (!shortsOnlyWanted()) {
      stopShortsOnly();
      return true;
    }
    if (shortsNavigating) return false;
    const list = shortsOnlyList();
    if (shortsWatch && shortsWatch.list === list) return true;
    stopShortsOnly();
    if (!list) return false;
    const w = (shortsWatch = {
      list,
      seen: null,
      held: false,
      timer: 0,
      frame: 0,
      rows: new MutationObserver(noteShortsRows),
      size: new ResizeObserver(noteShortsSize),
    });
    w.rows.observe(list, { childList: true });
    w.size.observe(list);
    return true;
  },
  300,
  6000
);

function noteShortsRows() {
  const w = shortsWatch;
  if (!w || w.frame || (w.seen && w.seen.parentNode === w.list)) return;
  w.frame = requestAnimationFrame(checkShortsOnly);
}

function noteShortsSize() {
  const w = shortsWatch;
  if (!w) return;
  if (!w.held) checkShortsOnly();
  else if (!w.frame) w.frame = requestAnimationFrame(checkShortsOnly);
}

function checkShortsOnly() {
  const w = shortsWatch;
  if (!w) return;
  cancelAnimationFrame(w.frame);
  w.frame = 0;
  if (!w.list.isConnected) {
    stopShortsOnly();
    watchShortsOnlyWithRetry();
    return;
  }
  if (!shortsOnlyNow(w)) {
    clearTimeout(w.timer);
    w.timer = 0;
    if (w.held) releaseShortsHold(w);
  } else if (w.held) showShortsStatus(w);
  else if (!w.timer) w.timer = setTimeout(settleShortsOnly, SHORTS_SETTLE_MS);
}

function settleShortsOnly() {
  const w = shortsWatch;
  if (!w) return;
  w.timer = 0;
  if (w.held || !shortsOnlyNow(w)) return;
  w.held = true;
  document.documentElement.setAttribute(SHORTS_HOLD, "");
  showShortsStatus(w);
}

function shortsOnlyNow(w) {
  const list = w.list;
  w.seen = null;
  for (const el of list.children) {
    if (el.matches(CONTINUATION) || !el.offsetHeight) continue;
    w.seen = el;
    return false;
  }
  return list.getClientRects().length > 0 && !!list.querySelector(SHORTS_MARKS);
}

function showShortsStatus(w) {
  let el = document.getElementById(SHORTS_STATUS_ID);
  if (!el) {
    el = makeEl("div", { className: "ytr-status-line", attrs: { id: SHORTS_STATUS_ID, role: "status" } });
    el.addEventListener("click", stopShortsClick);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (el.isConnected) el.textContent = SHORTS_ONLY_TEXT;
      })
    );
  }
  const owner = w.list.parentElement;
  if (el.previousElementSibling !== owner) owner.after(el);
}

function stopShortsClick(e) {
  e.preventDefault();
  e.stopPropagation();
}

function releaseShortsHold(w) {
  w.held = false;
  document.documentElement.removeAttribute(SHORTS_HOLD);
  const el = document.getElementById(SHORTS_STATUS_ID);
  if (el) el.remove();
}

function stopShortsOnly() {
  const w = shortsWatch;
  if (!w) return;
  shortsWatch = null;
  w.rows.disconnect();
  w.size.disconnect();
  clearTimeout(w.timer);
  cancelAnimationFrame(w.frame);
  if (w.held) releaseShortsHold(w);
}

function rewatchShortsOnly() {
  const on = shortsOnlyOn();
  if (on !== shortsListening) {
    shortsListening = on;
    shortsNavigating = false;
    const method = on ? "addEventListener" : "removeEventListener";
    window[method]("yt-navigate-start", onShortsNavStart);
    window[method]("yt-navigate-finish", onShortsNavFinish);
    window[method]("popstate", onShortsPopstate);
  }
  if (shortsWatch || shortsOnlyWanted()) watchShortsOnlyWithRetry();
}

function onShortsNavStart() {
  shortsNavigating = true;
  stopShortsOnly();
}

function onShortsNavFinish() {
  shortsNavigating = false;
  rewatchShortsOnly();
}

function onShortsPopstate() {
  stopShortsOnly();
  rewatchShortsOnly();
}

const SUBS_HEADER_ID = "ytr-subs-header";

function subsHeaderMountTarget(browse) {
  const grid = browse.querySelector("ytd-rich-grid-renderer");
  if (grid && grid.parentNode) return { parent: grid.parentNode, before: grid };
  const host =
    browse.querySelector("#primary #contents") ||
    browse.querySelector("#contents") ||
    browse;
  return { parent: host, before: host.firstChild };
}

function mountSubsHeader(browse) {
  browse = browse || subsBrowse();
  if (!browse) return;
  if (document.getElementById(SUBS_HEADER_ID)) return;
  const target = subsHeaderMountTarget(browse);
  if (!target || !target.parent) return;

  const bar = document.createElement("div");
  bar.id = SUBS_HEADER_ID;

  const title = document.createElement("span");
  title.className = "ytr-subs-title";
  title.textContent = "Subscriptions";
  bar.appendChild(title);

  const vip = document.createElement("button");
  vip.id = "ytr-vip-toggle";
  vip.type = "button";
  vip.className = "ytr-vip-toggle";
  vip.dataset.vipToggle = "1";
  vip.textContent = "★ VIP";
  vip.setAttribute("aria-pressed", vipFilterOn ? "true" : "false");
  bar.appendChild(vip);

  target.parent.insertBefore(bar, target.before || null);
}

function removeSubsHeader() {
  const bar = document.getElementById(SUBS_HEADER_ID);
  if (bar) bar.remove();
  const browse = subsBrowse();
  if (browse)
    browse.querySelectorAll(".ytr-ovf, .ytr-stars").forEach((n) => n.remove());
}

function mutateStars(fn, done) {
  writeSync(STARS_KEY, fn, done);
}

function setChannelStars(key, val) {
  const next = Object.assign({}, starsCache);
  if (val >= 1 && val <= 5) next[key] = val;
  else delete next[key];
  starsCache = next;
  starsSelfWrite = true;
  mutateStars(
    (stars) => {
      if (val >= 1 && val <= 5) stars[key] = val;
      else delete stars[key];
    },
    (ok) => {
      if (ok) return;
      starsSelfWrite = false;
      starsCache = syncValue(syncRaw, STARS_KEY);
      refreshSubsRows();
      syncVipLoad();
    }
  );
  refreshSubsRows();
  syncVipLoad();
}

function onSubsClick(e) {
  const t = e.target;
  if (!t || !t.closest) return;

  if (subsTapRepeated(e)) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }

  if (!ctxAlive()) {
    if (t.closest(".ytr-stars, .ytr-ovf, [data-vip-toggle], #" + VIP_STATUS_ID)) {
      e.preventDefault();
      e.stopPropagation();
      showUpdatedNotice();
    }
    closeOverflowMenus();
    return;
  }

  const star = t.closest(".ytr-star");
  if (star) {
    e.preventDefault();
    e.stopPropagation();
    restampSubsRowsAt(star);
    const row = star.closest("[data-ytr-chan]");
    const key = row && row.getAttribute("data-ytr-chan");
    if (!key) return;
    const val = parseInt(star.dataset.star, 10);
    const current = starsCache[key] || 0;
    setChannelStars(key, val === current ? 0 : val);
    return;
  }

  if (t.closest("[data-vip-toggle]")) {
    e.preventDefault();
    e.stopPropagation();
    setVipFilter(!vipFilterOn);
    decorateSubscriptionsWithRetry();
    return;
  }

  const more = t.closest(".ytr-vip-more");
  if (more) {
    e.preventDefault();
    e.stopPropagation();
    const byKey = e.detail === 0 && more === document.activeElement;
    loadMoreVip();
    const browse = subsBrowse();
    if (byKey && browse) focusBeforeVipStatus(browse);
    return;
  }
  if (t.closest("#" + VIP_STATUS_ID)) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }

  const ovfBtn = t.closest("[data-ovf-btn]");
  if (ovfBtn) {
    e.preventDefault();
    e.stopPropagation();
    const wrap = ovfBtn.closest(".ytr-ovf");
    const wasOpen = wrap.classList.contains("is-open");
    restampSubsRowsAt(ovfBtn);
    closeOverflowMenus();
    if (!wasOpen && wrap.isConnected) openOverflowMenu(wrap, e.detail === 0);
    return;
  }

  const saveItem = t.closest("[data-ovf-save]");
  if (saveItem) {
    e.preventDefault();
    e.stopPropagation();
    if (restampSubsRowsAt(saveItem)) return;
    const row = saveItem.closest("[data-ytr-vid]");
    const vid = row && row.getAttribute("data-ytr-vid");
    const btn = saveItem.closest(".ytr-ovf").querySelector(".ytr-ovf-btn");
    const on = saveItem.getAttribute("aria-checked") === "true";
    const label = saveItem.querySelector(".ytr-ovf-name");
    toggleSavedFromRow(saveItem.dataset.ovfSave, vid, on, row, btn, label ? label.textContent : "");
    closeOverflowMenus();
    if (e.detail === 0 && btn) btn.focus({ preventScroll: true });
    return;
  }

  const archItem = t.closest("[data-ovf-archive]");
  if (archItem) {
    e.preventDefault();
    e.stopPropagation();
    if (restampSubsRowsAt(archItem)) return;
    const row = archItem.closest("[data-ytr-vid]");
    const vid = row && row.getAttribute("data-ytr-vid");
    const btn = archItem.closest(".ytr-ovf").querySelector(".ytr-ovf-btn");
    noteSubsTap(e);
    archiveFromRow(vid, row, btn, e.detail === 0);
    return;
  }

  if (t.closest("#" + SAVED_TOAST_ID)) return;
  if (t.closest(".ytr-stars, .ytr-ovf")) {
    e.preventDefault();
    e.stopPropagation();
    if (!t.closest(".ytr-ovf-menu")) closeOverflowMenus();
    return;
  }

  closeOverflowMenus();
}

chrome.storage.sync.get(SYNC_KEYS.concat(LEGACY_KEY), (res) => {
  SYNC_KEYS.forEach((k) => {
    if (!hasOwn(syncRaw, k)) syncRaw[k] = res[k];
  });
  syncSeeded = true;
  let settings = syncRaw[SETTINGS_KEY];
  if (!settings) {
    const legacy = res[LEGACY_KEY];
    settings = { masterEnabled: legacy === undefined ? true : !!legacy };
    chrome.storage.sync.set({ [SETTINGS_KEY]: settings });
    if (legacy !== undefined) chrome.storage.sync.remove(LEGACY_KEY);
  }
  togglesCache = readToggles(settings);
  apply(settings.masterEnabled);
  peekView = settings.peekView === "list" ? "list" : "grid";
  speedStep = readSpeedStep(settings);
  syncSpeedKeys(settings);
  if (reworkEnabled)
    document.documentElement.setAttribute("data-ytr-peek-view", peekView);
  blockedCache = syncValue(syncRaw, BLOCKED_KEY);
  topicsCache = storedTopics();
  topicsSeeded = true;
  starsCache = syncValue(syncRaw, STARS_KEY);
  if (
    reworkEnabled &&
    togglesCache.startOnSubscriptions === true &&
    location.pathname === "/" &&
    !readOpenCourseHint()
  ) {
    documentDoomed = true;
    location.replace(location.origin + "/feed/subscriptions");
    return;
  }
  redirectShorts();
  rewatchShortsOnly();
  if (!localAnswered) reapplyBlockedSweep();
  startOnPage();
});

function startOnPage() {
  if (!topicsSeeded || !localAnswered || documentDoomed) return;
  const sweepAgain = blockedSweepTimer === null || restampInputsChanged();
  pruneOrphanProgress();
  pruneOrphanSaved();
  adoptScrapedTopicNames();
  mountLearningHomeWithRetry();
  decorateSubscriptionsWithRetry();
  decorateHomeWithRetry();
  roomTickWithRetry();
  wireNativeBlockMenuWithRetry();
  mountPlaylistAddWithRetry();
  scrapePlaylistPageWithRetry();
  if (sweepAgain) reapplyBlockedSweep();
  backfillMissingPlaylistScrapes();
  markCurrentWatchRead();
  fillSavedFromWatch();
  requestIdleCallback(
    () => {
      if (needsMigrate(syncRaw)) migrateLegacy();
    },
    { timeout: 2000 }
  );
}

chrome.storage.local.get(
  { [PROGRESS_KEY]: {}, [READ_KEY]: {}, [ARCHIVED_KEY]: {}, [SAVED_KEY]: {} },
  (res) => {
    localAnswered = true;
    if (res) {
      progressInStore = res[PROGRESS_KEY] || {};
      progressCache = storedProgress();
      progressSeeded = true;
      readCache = res[READ_KEY] || {};
      archivedCache = res[ARCHIVED_KEY] || {};
      savedCache = res[SAVED_KEY] || {};
      savedSeeded = true;
    }
    startOnPage();
  }
);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[PROGRESS_KEY]) {
    progressInStore = changes[PROGRESS_KEY].newValue || {};
    progressCache = storedProgress();
    adoptScrapedTopicNames();
    refreshLearningHome();
    if (location.pathname === "/watch") roomTickWithRetry();
  }
  if (area === "local" && changes[READ_KEY]) {
    readCache = changes[READ_KEY].newValue || {};
    refreshSubsRows();
  }
  if (area === "local" && changes[ARCHIVED_KEY]) {
    archivedCache = changes[ARCHIVED_KEY].newValue || {};
    refreshSubsRows();
    syncVipLoad();
  }
  if (area === "local" && changes[SAVED_KEY]) {
    savedCache = changes[SAVED_KEY].newValue || {};
    renderLearningHome();
  }
  if (area === "sync" && SYNC_KEYS.some((k) => changes[k])) {
    const prevRaw = Object.assign({}, syncRaw);
    SYNC_KEYS.forEach((k) => {
      if (!changes[k]) return;
      prevRaw[k] = changes[k].oldValue;
      syncRaw[k] = changes[k].newValue;
    });
    if (!syncSeeded) return;
    if (changes[SETTINGS_KEY])
      foldBack(changes[SETTINGS_KEY].oldValue, changes[SETTINGS_KEY].newValue);
    if (needsMigrate(syncRaw)) migrateLegacy();
    const prevSettings = prevRaw[SETTINGS_KEY];
    const prev = prevSettings && typeof prevSettings === "object" ? prevSettings : {};
    const next = syncSettingsOf(syncRaw);
    const differs = (key) =>
      JSON.stringify(syncValue(prevRaw, key)) !== JSON.stringify(syncValue(syncRaw, key));
    const masterChanged = !!prev.masterEnabled !== !!next.masterEnabled;
    const topicsChanged = differs(TOPICS_KEY);
    const starsChanged = differs(STARS_KEY);
    const togglesChanged =
      JSON.stringify(prev.toggles || {}) !== JSON.stringify(next.toggles || {});
    const blockedChanged = differs(BLOCKED_KEY);

    topicsCache = storedTopics();
    topicsSeeded = true;
    if (starsChanged) starsCache = syncValue(syncRaw, STARS_KEY);
    togglesCache = readToggles(next);
    applyToggles();
    if (blockedChanged) blockedCache = syncValue(syncRaw, BLOCKED_KEY);
    speedStep = readSpeedStep(next);
    syncSpeedKeys(next);
    const nextView = next.peekView === "list" ? "list" : "grid";
    const viewMoved = (prev.peekView === "list") !== (nextView === "list");
    if (viewMoved && nextView !== peekView) {
      peekView = nextView;
      if (reworkEnabled)
        document.documentElement.setAttribute("data-ytr-peek-view", peekView);
      markPeekViewButtons();
      decorateHomeWithRetry();
    }

    if (masterChanged) {
      apply(next.masterEnabled);
      if (reworkEnabled)
        document.documentElement.setAttribute("data-ytr-peek-view", peekView);
      redirectShorts();
      rewatchShortsOnly();
      if (!reworkEnabled) {
        removeSubsHeader();
        setVipFilter(false);
        setPeek(false);
        document.documentElement.removeAttribute("data-ytr-peek-view");
        const STAMPS = [
          "data-ytr-blocked", "data-ytr-chan", "data-ytr-vid", "data-ytr-read",
          "data-ytr-star", "data-ytr-archived", "data-ytr-saved",
        ];
        document
          .querySelectorAll(STAMPS.map((a) => "[" + a + "]").join(","))
          .forEach((el) => STAMPS.forEach((a) => el.removeAttribute(a)));
        closeOverflowMenus();
        removeNativeBlockItem();
        unwireNativeBlockMenu();
        removePlaylistAdd();
        removeSyncNotice();
        removeSavedToast();
      }
      wireNativeBlockMenuWithRetry();
      mountPlaylistAddWithRetry();
      scrapePlaylistPageWithRetry();
      mountLearningHome();
      renderLearningHome();
      decorateSubscriptionsWithRetry();
      decorateHomeWithRetry();
      reapplyBlockedSweep();
      stampLeftHomeFeed();
      roomTickWithRetry();
      refreshSubsRows();
      refreshSubsSaved();
      backfillMissingPlaylistScrapes();
      fillSavedFromWatch();
      return;
    }

    if (togglesChanged) {
      redirectShorts();
      rewatchShortsOnly();
      if (peekOn && (togglesCache.replaceHome === false || togglesCache.showFeed === false))
        setPeek(false);
      mountLearningHomeWithRetry();
      renderLearningHome();
      roomTickWithRetry();
      decorateHomeWithRetry();
      stampLeftHomeFeed();
      const suggestionsShown = (t) => t.hideWatchSuggestions === false;
      if (
        reworkEnabled &&
        !isEmptyKind(blockedCache) &&
        suggestionsShown(readToggles(prev)) !== suggestionsShown(togglesCache)
      )
        reapplyBlockedSweep();
    }
    if (blockedChanged) {
      if (blockedOnlyJoined(syncValue(prevRaw, BLOCKED_KEY))) restampJoinedNames();
      else reapplyBlockedSweep();
    }
    if (topicsChanged) {
      pruneOrphansLater();
      scrapePlaylistPageWithRetry();
      mountLearningHome();
      refreshLearningHome();
      if (location.pathname === "/watch") {
        roomTickWithRetry();
        fillSavedFromWatch();
      }
      refreshPlaylistAddButton();
      rebuildPlaylistPanel();
      refreshSubsSaved();
    }
    if (starsChanged) {
      if (starsSelfWrite) starsSelfWrite = false;
      else {
        refreshSubsRows();
        syncVipLoad();
      }
    }
  }
});
