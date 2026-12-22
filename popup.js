const SETTINGS_KEY = "settings";
const TOPICS_KEY = "topics";
const STARS_KEY = "stars";
const BLOCKED_KEY = "blocked";
const SYNC_KEYS = [SETTINGS_KEY, TOPICS_KEY, STARS_KEY, BLOCKED_KEY];
const DEFAULT_SETTINGS = { masterEnabled: true };
const LEGACY_FIELD = {
  [TOPICS_KEY]: "topics",
  [STARS_KEY]: "stars",
  [BLOCKED_KEY]: "blockedCreators",
};
const MIRROR_TAG = "mirrorTag";
const MIRROR_FROM = "mirrorFrom";
const MIRROR_BUDGET = 7000;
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
const SPEED_STEPS = [0.25, 0.5, 1];
const DEFAULT_SPEED_STEP = 0.25;

function readSpeedStep(settings) {
  const n = settings && Number(settings.speedStep);
  return SPEED_STEPS.indexOf(n) >= 0 ? n : DEFAULT_SPEED_STEP;
}

const DEFAULT_SPEED_KEY_DOWN = "[";
const DEFAULT_SPEED_KEY_UP = "]";

function isBindableKey(key) {
  if (typeof key !== "string" || key.length < 1 || key.length > 20) return false;
  if (key === "Tab" || key === "Enter") return false;
  return !/^F([1-9]|1[0-9]|2[0-4])$/.test(key);
}

function readSpeedKey(settings, field, fallback) {
  const k = settings && settings[field];
  return isBindableKey(k) ? k : fallback;
}

function keyFace(key) {
  return key === " " ? "Space" : key;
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

function isHeldEnter(e) {
  return e.key === "Enter" && e.repeat && !e.isComposing && e.keyCode !== 229;
}

const master = document.getElementById("master-toggle");
const toggleInputs = Array.prototype.slice.call(
  document.querySelectorAll("input[data-toggle]")
);
const speedStepSelect = document.getElementById("speed-step");
const speedKeyCaps = [
  [document.getElementById("speed-key-down"), "speedKeyDown", DEFAULT_SPEED_KEY_DOWN],
  [document.getElementById("speed-key-up"), "speedKeyUp", DEFAULT_SPEED_KEY_UP],
];
let capturingCap = null;
const blockedList = document.getElementById("blocked-list");
const blockedEmpty = document.getElementById("blocked-empty");

const syncError = document.getElementById("sync-error");
const captureStatus = document.getElementById("capture-status");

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

function syncValue(res, key) {
  const s = res[SETTINGS_KEY] && typeof res[SETTINGS_KEY] === "object" ? res[SETTINGS_KEY] : {};
  const v = res[key] !== undefined ? res[key] : s[LEGACY_FIELD[key]];
  if (key === "topics") return Array.isArray(v) ? v : [];
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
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

function syncBytes(key, value) {
  return key.length + jsonBytes(value);
}

function jsonBytes(v) {
  if (v === null) return 4;
  if (typeof v === "boolean") return v ? 4 : 5;
  if (typeof v === "number") {
    if (!isFinite(v)) return 4;
    if (Number.isInteger(v) && v >= -2147483648 && v <= 2147483647) return String(v).length;
    const a = Math.abs(v);
    if (a >= 1e12 || a < 1e-6) return v.toExponential().length;
    const t = String(v);
    return t.length + (/[.e]/.test(t) ? 0 : 2);
  }
  if (typeof v === "string") {
    let n = 2;
    for (let i = 0; i < v.length; i++) {
      const c = v.charCodeAt(i);
      if (c === 0x22 || c === 0x5c || c === 8 || c === 9 || c === 10 || c === 12 || c === 13) n += 2;
      else if (c < 0x20 || c === 0x3c || c === 0x2028 || c === 0x2029) n += 6;
      else if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c < 0xdc00 && (v.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
        n += 4;
        i++;
      } else n += 3;
    }
    return n;
  }
  if (typeof v !== "object") return 0;
  let n = 2;
  let count = 0;
  if (Array.isArray(v)) {
    v.forEach((x) => {
      n += x === undefined || typeof x === "function" ? 4 : jsonBytes(x);
      count++;
    });
  } else {
    Object.keys(v).forEach((k) => {
      if (v[k] === undefined || typeof v[k] === "function") return;
      n += jsonBytes(k) + 1 + jsonBytes(v[k]);
      count++;
    });
  }
  return n + Math.max(count - 1, 0);
}

function fingerprint(value) {
  const str = canonJSON(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function mirrorTag(settings) {
  const m = {};
  Object.keys(LEGACY_FIELD).forEach((key) => {
    if (hasOwn(settings, LEGACY_FIELD[key])) m[LEGACY_FIELD[key]] = settings[LEGACY_FIELD[key]];
  });
  return fingerprint(m);
}

function mirrorIsForeign(settings) {
  const any = Object.keys(LEGACY_FIELD).some((k) => hasOwn(settings, LEGACY_FIELD[k]));
  return any && settings[MIRROR_TAG] !== mirrorTag(settings);
}

function isEmptyKind(v) {
  return Array.isArray(v) ? v.length === 0 : !v || Object.keys(v).length === 0;
}

function withMirror(settings, kinds) {
  const base = Object.assign({}, settings);
  Object.keys(LEGACY_FIELD).forEach((k) => delete base[LEGACY_FIELD[k]]);
  delete base[MIRROR_TAG];
  const mirrored = {
    topics: kinds.topics.map((t) => {
      if (!t || typeof t !== "object") return t;
      const copy = Object.assign({}, t);
      delete copy.videos;
      return copy;
    }),
    stars: kinds.stars,
    blocked: kinds.blocked,
  };
  const tiers = [["topics", "stars", BLOCKED_KEY], ["topics"], []];
  for (let i = 0; i < tiers.length; i++) {
    const s = Object.assign({}, base);
    tiers[i].forEach((k) => {
      if (!isEmptyKind(mirrored[k])) s[LEGACY_FIELD[k]] = mirrored[k];
    });
    if (tiers[i].some((k) => hasOwn(s, LEGACY_FIELD[k]))) s[MIRROR_TAG] = mirrorTag(s);
    if (syncBytes(SETTINGS_KEY, s) <= MIRROR_BUDGET || i === tiers.length - 1) return s;
  }
}

function writeItems(res, key, mutate) {
  const s0 = res[SETTINGS_KEY] && typeof res[SETTINGS_KEY] === "object" ? res[SETTINGS_KEY] : null;
  const foreign = mirrorIsForeign(s0);
  let s = s0;
  const items = {};
  let stuck = false;
  if (key === SETTINGS_KEY) {
    s = Object.assign({}, DEFAULT_SETTINGS, s0);
    mutate(s);
  } else {
    const leg = hasOwn(s0, LEGACY_FIELD[key]) ? s0[LEGACY_FIELD[key]] : undefined;
    const plain = Object.assign({}, syncValue(res, key));
    let value = Object.assign({}, plain);
    if (res[key] !== undefined && foreign && leg && typeof leg === "object")
      Object.keys(leg).forEach((k) => {
        if (!hasOwn(value, k) || blockTime(leg[k]) > blockTime(value[k])) value[k] = leg[k];
      });
    mutate(value);
    if (syncBytes(key, value) > ITEM_CAP) {
      value = plain;
      mutate(value);
      stuck = true;
    }
    items[key] = value;
  }
  if (!s) return items;
  let next;
  if (foreign) {
    next = Object.assign({}, s);
    if (key !== SETTINGS_KEY) {
      const field = LEGACY_FIELD[key];
      let f = items[key];
      if (stuck) {
        f = Object.assign({}, next[field] && typeof next[field] === "object" ? next[field] : {});
        mutate(f);
      }
      if (isEmptyKind(f)) delete next[field];
      else next[field] = f;
    }
  } else {
    next = withMirror(s, {
      topics: syncValue(res, "topics"),
      stars: syncValue(res, "stars"),
      blocked: key === BLOCKED_KEY ? items[key] : syncValue(res, BLOCKED_KEY),
    });
  }
  next[MIRROR_FROM] = fingerprint(s0);
  const kinds = {
    topics: syncValue(res, "topics"),
    stars: syncValue(res, "stars"),
    blocked: key === BLOCKED_KEY ? items[key] : syncValue(res, BLOCKED_KEY),
  };
  ["blocked", "stars", MIRROR_FROM, "topics"].forEach((k) => {
    if (syncBytes(SETTINGS_KEY, next) <= ITEM_CAP) return;
    if (k === MIRROR_FROM) delete next[MIRROR_FROM];
    else if (hasOwn(next, LEGACY_FIELD[k]) && holds(k, kinds[k], next[LEGACY_FIELD[k]]))
      delete next[LEGACY_FIELD[k]];
  });
  if (syncBytes(SETTINGS_KEY, next) <= ITEM_CAP || key === SETTINGS_KEY) items[SETTINGS_KEY] = next;
  return items;
}

const ITEM_CAP = 8192;

function holds(key, own, field) {
  const has = (list, x) => Array.isArray(list) && list.some((y) => y && y.id === x.id);
  if (key === "topics")
    return (Array.isArray(field) ? field : []).every((lt) => {
      if (!lt || typeof lt !== "object") return true;
      const t = (Array.isArray(own) ? own : []).find((x) => x && x.id === lt.id);
      return (
        !!t &&
        ["playlists", "videos"].every((l) =>
          (Array.isArray(lt[l]) ? lt[l] : []).every((x) => !x || has(t[l], x))
        ) &&
        !(lt.name && !t.name)
      );
    });
  const o = own && typeof own === "object" ? own : {};
  return Object.keys(field && typeof field === "object" ? field : {}).every(
    (k) => hasOwn(o, k) && !(key === "blocked" && blockTime(field[k]) > blockTime(o[k]))
  );
}

function syncFailureText(err) {
  const m = String((err && err.message) || "");
  if (/WRITE_OPERATIONS/i.test(m))
    return "Chrome sync is limiting how fast LearnTube can save, so that wasn't saved. Try again in a little while.";
  if (/quota/i.test(m))
    return "LearnTube's synced storage is full — that wasn't saved. Open or reload a YouTube tab so LearnTube can tidy it, then try again.";
  return "LearnTube couldn't save that change. Please try again.";
}

function showSyncError(text) {
  syncError.textContent = text || "";
  syncError.hidden = !text;
}

function writeSync(key, mutate) {
  chrome.storage.sync.get(SYNC_KEYS, (res) => {
    let items;
    try {
      items = writeItems(res, key, mutate);
    } catch (e) {
      console.warn("[LearnTube] " + key + " write not attempted:", e && e.message);
      showSyncError("LearnTube couldn't save that change. Please try again.");
      render();
      return;
    }
    chrome.storage.sync.set(items, () => {
      const err = chrome.runtime.lastError;
      showSyncError(err ? syncFailureText(err) : "");
      if (err) render();
    });
  });
}

function writeSettings(mutate) {
  writeSync(SETTINGS_KEY, mutate);
}

let blockedNames = {};

function render() {
  chrome.storage.local.get({ blockedNames: {} }, (local) => {
    blockedNames = (local && local.blockedNames) || {};
    chrome.storage.sync.get(SYNC_KEYS, (res) => {
      const s = res[SETTINGS_KEY];
      renderFrom(s && typeof s === "object" ? s : DEFAULT_SETTINGS, syncValue(res, BLOCKED_KEY));
    });
  });
}

function renderFrom(settings, blocked) {
  master.checked = !!settings.masterEnabled;
  const t = Object.assign({}, DEFAULT_TOGGLES, settings.toggles || {});
  toggleInputs.forEach((input) => {
    input.checked = t[input.dataset.toggle] !== false;
  });
  speedStepSelect.value = String(readSpeedStep(settings));
  renderSpeedKeys(settings);
  renderBlocked(blocked);
}

function renderSpeedKeys(settings) {
  speedKeyCaps.forEach(([el, field, fallback]) => {
    if (!el || el === capturingCap) return;
    const face = el.querySelector(".keycap-face");
    const key = readSpeedKey(settings, field, fallback);
    face.textContent = keyFace(key);
    el.setAttribute(
      "aria-label",
      speedKeyName(field) + ": " + keyFace(key) + ". Click, then press a key to change it."
    );
  });
}

function speedKeyName(field) {
  return (field === "speedKeyUp" ? "Speed up" : "Slow down") + " key";
}

function announce(text) {
  captureStatus.textContent = text;
}

function startCapture(el) {
  if (capturingCap && capturingCap !== el) stopCapture();
  capturingCap = el;
  el.classList.add("is-capturing");
  el.querySelector(".keycap-face").textContent = "press a key…";
  const text = speedKeyName(capFieldOf(el)) + ": press a key now. Escape cancels.";
  el.setAttribute("aria-label", text);
  announce(text);
}

function capFieldOf(el) {
  return el === speedKeyCaps[1][0] ? "speedKeyUp" : "speedKeyDown";
}

function stopCapture(message) {
  const el = capturingCap;
  capturingCap = null;
  if (el) el.classList.remove("is-capturing");
  chrome.storage.sync.get({ [SETTINGS_KEY]: DEFAULT_SETTINGS }, (res) => {
    const settings = res[SETTINGS_KEY] || DEFAULT_SETTINGS;
    renderSpeedKeys(settings);
    if (message) announce(message);
    else if (el && !capturingCap) {
      const field = capFieldOf(el);
      const fallback = field === "speedKeyUp" ? DEFAULT_SPEED_KEY_UP : DEFAULT_SPEED_KEY_DOWN;
      announce(
        speedKeyName(field) + " unchanged: " + keyFace(readSpeedKey(settings, field, fallback)) + "."
      );
    }
  });
}

function displayChannelKey(key) {
  try {
    return decodeURIComponent(key);
  } catch {
    return key;
  }
}

function renderedBlockedKeys() {
  return Array.from(blockedList.querySelectorAll("[data-unblock]"), (btn) => btn.dataset.unblock);
}

function focusTargetAfterRender(previousKeys, nextKeys) {
  const active = document.activeElement;
  if (!blockedList.contains(active) || !active.dataset.unblock) return null;
  const key = active.dataset.unblock;
  if (nextKeys.includes(key)) return key;
  const index = previousKeys.indexOf(key);
  for (let i = index + 1; i < previousKeys.length; i++) {
    if (nextKeys.includes(previousKeys[i])) return previousKeys[i];
  }
  for (let i = index - 1; i >= 0; i--) {
    if (nextKeys.includes(previousKeys[i])) return previousKeys[i];
  }
  return "";
}

function blockedChannels(blocked) {
  const groupOf = new Map();
  const groups = new Set();
  Object.keys(blocked).forEach((key) => {
    const other = blockOther(blocked[key]);
    const names = other ? [key, other] : [key];
    const group = { keys: [key], names: new Set(names), time: blockTime(blocked[key]) };
    names.forEach((name) => {
      const met = groupOf.get(name);
      if (!met || !groups.has(met)) return;
      groups.delete(met);
      met.keys.forEach((k) => group.keys.push(k));
      met.names.forEach((n) => group.names.add(n));
      group.time = Math.max(group.time, met.time);
    });
    group.names.forEach((name) => groupOf.set(name, group));
    groups.add(group);
  });
  return Array.from(groups, (group) => {
    const handle = Array.from(group.names).find((name) => name[0] === "@");
    return {
      key: group.keys.find((k) => k[0] === "@") || group.keys[0],
      keys: group.keys,
      names: Array.from(group.names),
      label: handle
        ? displayChannelKey(handle)
        : (hasOwn(blockedNames, group.keys[0]) && blockedNames[group.keys[0]]) || displayChannelKey(group.keys[0]),
      time: group.time,
    };
  }).sort((a, b) => b.time - a.time);
}

function renderBlocked(blocked) {
  const channels = blockedChannels(blocked || {});
  const keys = channels.map((c) => c.key);
  const labels = channels.map((c) => c.label);
  const previousKeys = renderedBlockedKeys();
  const previousLabels = Array.from(blockedList.querySelectorAll(".blocked-key"), (el) => el.textContent);
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (same(previousKeys, keys) && same(previousLabels, labels)) return;
  const focusKey = focusTargetAfterRender(previousKeys, keys);
  blockedList.textContent = "";
  blockedEmpty.style.display = keys.length ? "none" : "";
  channels.forEach((channel) => {
    const row = document.createElement("div");
    row.className = "blocked-row";
    const label = document.createElement("span");
    label.className = "blocked-key";
    label.textContent = channel.label;
    row.appendChild(label);
    const x = document.createElement("button");
    x.className = "blocked-x";
    x.type = "button";
    x.dataset.unblock = channel.key;
    x.textContent = "✕";
    x.setAttribute("aria-label", "Unblock " + channel.label);
    row.appendChild(x);
    blockedList.appendChild(row);
  });
  if (focusKey === null) return;
  const target = focusKey
    ? Array.from(blockedList.querySelectorAll("[data-unblock]")).find((btn) => btn.dataset.unblock === focusKey)
    : blockedEmpty;
  if (target) target.focus();
}

render();

master.addEventListener("change", () => {
  writeSettings((s) => {
    s.masterEnabled = master.checked;
  });
});

toggleInputs.forEach((input) => {
  input.addEventListener("change", () => {
    writeSettings((s) => {
      s.toggles = Object.assign({}, DEFAULT_TOGGLES, s.toggles || {});
      s.toggles[input.dataset.toggle] = input.checked;
    });
  });
});

speedStepSelect.addEventListener("change", () => {
  const step = Number(speedStepSelect.value);
  writeSettings((s) => {
    s.speedStep = SPEED_STEPS.indexOf(step) >= 0 ? step : DEFAULT_SPEED_STEP;
  });
});

speedKeyCaps.forEach(([el]) => {
  if (!el) return;
  el.addEventListener("focusout", () => {
    if (capturingCap === el) stopCapture();
  });
  el.addEventListener("click", () => {
    if (capturingCap === el) stopCapture();
    else startCapture(el);
  });
});

window.addEventListener(
  "keydown",
  (e) => {
    if (!isHeldEnter(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  },
  true
);

document.addEventListener(
  "keydown",
  (e) => {
    if (!capturingCap) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    const key = e.key;
    if (
      key === "Shift" ||
      key === "Control" ||
      key === "Alt" ||
      key === "Meta" ||
      key === "AltGraph"
    )
      return;
    if (!speedKeyModifiersOk(e)) return;
    if (key !== "Escape" && key !== "Backspace" && key !== "Delete" && !isBindableKey(key))
      return;
    if (key === "Escape") {
      stopCapture();
      return;
    }
    const cap = capturingCap;
    const field = capFieldOf(cap);
    const other = field === "speedKeyUp" ? "speedKeyDown" : "speedKeyUp";
    const fallback =
      field === "speedKeyUp" ? DEFAULT_SPEED_KEY_UP : DEFAULT_SPEED_KEY_DOWN;
    const otherFallback =
      field === "speedKeyUp" ? DEFAULT_SPEED_KEY_DOWN : DEFAULT_SPEED_KEY_UP;
    const next = key === "Backspace" || key === "Delete" ? fallback : key;
    writeSettings((s) => {
      if (readSpeedKey(s, other, otherFallback) === next)
        s[other] = readSpeedKey(s, field, fallback);
      s[field] = next;
    });
    stopCapture(speedKeyName(field) + " set to " + keyFace(next) + ".");
  },
  true
);

document.addEventListener("click", (e) => {
  if (!capturingCap) return;
  if (capturingCap.contains(e.target)) return;
  stopCapture();
});

blockedList.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-unblock]");
  if (!btn) return;
  const key = btn.dataset.unblock;
  writeSync(BLOCKED_KEY, (b) => {
    const channel = blockedChannels(b).find((c) => c.names.indexOf(key) >= 0);
    (channel ? channel.keys : [key]).forEach((k) => delete b[k]);
  });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && SYNC_KEYS.some((k) => changes[k])) render();
  if (area === "local" && changes.blockedNames) render();
});
