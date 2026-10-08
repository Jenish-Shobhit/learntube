// Settings panel. It only reads/writes chrome.storage.sync; content.js reacts.
// v1.2.22: one sync item per kind — `settings` (the switches, master, speed),
// `topics`, `stars`, `blocked` — each read-modify-written on its own, so no write
// clobbers another kind and a full one can't block the rest. `settings` also
// keeps a MIRROR of the other three for builds older than v1.2.22 (content.js
// §v1.2.22 has the whole story). The keys, the mirror rules and the failure
// wording below are duplicated in content.js — keep them in sync.
const SETTINGS_KEY = "settings";
const BLOCKED_KEY = "blocked";
const SYNC_KEYS = [SETTINGS_KEY, "topics", "stars", BLOCKED_KEY];
const DEFAULT_SETTINGS = { masterEnabled: true };
const LEGACY_FIELD = { topics: "topics", stars: "stars", blocked: "blockedCreators" };
const MIRROR_TAG = "mirrorTag";
const MIRROR_FROM = "mirrorFrom";
const MIRROR_BUDGET = 7000;
// The nine switches. The six hides + showFeed ON, startOnSubscriptions OFF,
// speedButtons ON — an absent field reads as its default, so this equals
// LearnTube 1.0 exactly (plus the feed button and speed control).
const DEFAULT_TOGGLES = {
  hideShorts: true,
  hideWatchSuggestions: true,
  hideComments: true,
  hideEndCards: true,
  simplifyMasthead: true,
  replaceHome: true,
  showFeed: true, // the Library's "Show feed" (Peek) button — off = no button at all
  startOnSubscriptions: false,
  speedButtons: true, // Patch 2: the "−  1.00×  +" control on every watch page
};
// Patch 2: how much one press of − / + moves the speed. A NUMBER, so it rides
// settings.speedStep directly (like peekView), not settings.toggles. Anything
// off this list reads as the default. Kept in sync with content.js.
const SPEED_STEPS = [0.25, 0.5, 1];
const DEFAULT_SPEED_STEP = 0.25;

function readSpeedStep(settings) {
  const n = settings && Number(settings.speedStep);
  return SPEED_STEPS.indexOf(n) >= 0 ? n : DEFAULT_SPEED_STEP;
}

// Patch 3: the two speed hotkeys. Plain settings fields holding one e.key each
// (the key FACE, so the box below can show back exactly what was pressed).
// Kept in sync with content.js.
const DEFAULT_SPEED_KEY_DOWN = "[";
const DEFAULT_SPEED_KEY_UP = "]";

// May this key face be a shortcut at all? Asked before a binding is WRITTEN and
// again when one is READ, so a value the UI would refuse can't slip in by hand-
// editing storage. Tab and Enter would cost the watch page something with no way
// back from inside it (focus navigation; every keyboard activation of a link or
// button), and F1-F24 belong to the browser. Kept in sync with content.js.
function isBindableKey(key) {
  if (typeof key !== "string" || key.length < 1 || key.length > 20) return false;
  if (key === "Tab" || key === "Enter") return false;
  return !/^F([1-9]|1[0-9]|2[0-4])$/.test(key);
}

function readSpeedKey(settings, field, fallback) {
  const k = settings && settings[field];
  return isBindableKey(k) ? k : fallback;
}

// What to print on the cap. A space would be an invisible label, so it gets a
// name; everything else is shown as the layout produced it.
function keyFace(key) {
  return key === " " ? "Space" : key;
}

// Which modifier states let a press count as a key the user meant. Meta never
// does; ctrl / alt never do EXCEPT as AltGr, which is not a modifier but part of
// the character (AltGr sets altKey everywhere, and ctrlKey too on Windows).
// Duplicated in content.js — keep the two in sync.
function speedKeyModifiersOk(e) {
  if (e.metaKey) return false;
  const altGraph =
    typeof e.getModifierState === "function" && e.getModifierState("AltGraph");
  if (altGraph) return true;
  return !e.ctrlKey && !e.altKey;
}

const master = document.getElementById("master-toggle");
const toggleInputs = Array.prototype.slice.call(
  document.querySelectorAll("input[data-toggle]")
);
const speedStepSelect = document.getElementById("speed-step");
// [element, settings field, default] for each capture box.
const speedKeyCaps = [
  [document.getElementById("speed-key-down"), "speedKeyDown", DEFAULT_SPEED_KEY_DOWN],
  [document.getElementById("speed-key-up"), "speedKeyUp", DEFAULT_SPEED_KEY_UP],
];
// The box currently listening for a key, if any (only ever one).
let capturingCap = null;
const blockedList = document.getElementById("blocked-list");
const blockedEmpty = document.getElementById("blocked-empty");

const syncError = document.getElementById("sync-error");

function hasOwn(obj, key) {
  return !!obj && typeof obj === "object" && Object.prototype.hasOwnProperty.call(obj, key);
}

// A kind's stored value: its own key once that exists, else its v1.2.21 field
// inside `settings`, else empty.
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

// Chrome's exact byte count for an item (content.js has the reasons).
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
  let h = 0x811c9dc5; // FNV-1a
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

// The mirror rebuilt from the three kinds — content.js withMirror, verbatim in
// effect: topics without their saved `videos`, every non-empty kind that fits
// MIRROR_BUDGET (stars and blocks dropped first), and the fingerprint.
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

// The items one write sets — content.js restItems, cut down to what the popup
// writes: `settings`, or the blocklist (its key + the mirror). With our own
// mirror, the mirror is rebuilt from the keys (withMirror); a foreign one (a
// v1.2.21 device's edit, the pre-update data) holds content only content.js
// folds, so it is kept as read with just the blocklist's field following the
// write. Either way the write records which `settings` it read (MIRROR_FROM).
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
        if (!hasOwn(value, k) || leg[k] > value[k]) value[k] = leg[k]; // newest block wins
      });
    mutate(value);
    if (syncBytes(key, value) > ITEM_CAP) {
      // the fold doesn't fit yet: the change goes to the key as stored (content.js
      // folds the rest once there is room)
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
        mutate(f); // the unblock follows into the foreign field, so a later fold can't undo it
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
  // A foreign `settings` can sit right at the cap (a v1.2.21 device filled it).
  // A write that fits must not be refused for the mirror's sake: drop mirror
  // fields the keys already hold — blocks, stars, then MIRROR_FROM, the topics
  // LAST (a v1.2.21 device without settings.topics prunes its progress) — and
  // if that's still not enough, an unblock leaves `settings` alone. A switch's
  // write IS `settings`, so it goes out regardless and a refusal is shown, never
  // swallowed. (Same as content.js.)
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

// Does a kind's key already hold everything its mirror field has? (content.js:
// foldLegacy(...) === null.)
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
    (k) => hasOwn(o, k) && !(key === "blocked" && field[k] > o[k])
  );
}

// Chrome's own words, measured: "Resource::kQuotaBytesPerItem quota exceeded"
// (the 8 KB item cap) and "This request exceeds the
// MAX_WRITE_OPERATIONS_PER_MINUTE quota." (the rate limit; also per hour).
// The popup only writes `settings` and the blocklist. An unblock only shrinks
// its item, and LearnTube keeps `settings` well under the cap — unless a device
// still on v1.2.21 filled the mirror, which an open YouTube tab folds and trims
// on its own. Hence the advice.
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

// Read-modify-write ONE kind (never clobbers another). `mutate` edits its
// current value in place (settings: the whole object). Before v1.2.22 a refused
// write vanished without a word and the switch just stayed flipped; now the
// line at the top says why and every control is repainted from what storage
// actually holds. (The YouTube tabs queue their writes on a Web Lock; this page
// has another origin and can't join it — its writes are single, quick ones.)
function writeSync(key, mutate) {
  chrome.storage.sync.get(SYNC_KEYS, (res) => {
    let items;
    try {
      items = writeItems(res, key, mutate);
    } catch (e) {
      // nothing written: say so and repaint from storage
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

// Paint every control from storage.
function render() {
  chrome.storage.sync.get(SYNC_KEYS, (res) => {
    const s = res[SETTINGS_KEY];
    renderFrom(s && typeof s === "object" ? s : DEFAULT_SETTINGS, syncValue(res, BLOCKED_KEY));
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

// Paint both caps from settings. A box mid-capture keeps its "press a key…"
// prompt — a storage write from another surface must not steal the prompt away
// from a user who is standing on the key.
function renderSpeedKeys(settings) {
  speedKeyCaps.forEach(([el, field, fallback]) => {
    if (!el || el === capturingCap) return;
    const face = el.querySelector(".keycap-face");
    const key = readSpeedKey(settings, field, fallback);
    face.textContent = keyFace(key); // key face -> textContent, never innerHTML
    el.setAttribute(
      "aria-label",
      (field === "speedKeyUp" ? "Speed up" : "Speed down") +
        " key: " +
        keyFace(key) +
        ". Click, then press a key to change it."
    );
  });
}

function startCapture(el) {
  if (capturingCap && capturingCap !== el) stopCapture();
  capturingCap = el;
  el.classList.add("is-capturing");
  el.querySelector(".keycap-face").textContent = "press a key…";
}

// Leave capture mode and repaint from storage (so a cancel restores the real
// key, and a save shows the one just written).
function stopCapture() {
  const el = capturingCap;
  capturingCap = null;
  if (el) el.classList.remove("is-capturing");
  chrome.storage.sync.get({ [SETTINGS_KEY]: DEFAULT_SETTINGS }, (res) => {
    renderSpeedKeys(res[SETTINGS_KEY] || DEFAULT_SETTINGS);
  });
}

// The Blocked list (Phase 3): each key as plain text + a ✕ that unblocks it.
function renderBlocked(blocked) {
  blockedList.textContent = "";
  const keys = Object.keys(blocked || {});
  keys.sort((a, b) => (blocked[b] || 0) - (blocked[a] || 0)); // newest first
  blockedEmpty.style.display = keys.length ? "none" : "";
  keys.forEach((key) => {
    const row = document.createElement("div");
    row.className = "blocked-row";
    const label = document.createElement("span");
    label.className = "blocked-key";
    label.textContent = key; // channel key -> textContent, never innerHTML
    row.appendChild(label);
    const x = document.createElement("button");
    x.className = "blocked-x";
    x.type = "button";
    x.dataset.unblock = key; // key in dataset only
    x.textContent = "✕";
    x.setAttribute("aria-label", "Unblock " + key);
    row.appendChild(x);
    blockedList.appendChild(row);
  });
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

// Patch 2: the speed step — a number on the settings object, not a switch.
speedStepSelect.addEventListener("change", () => {
  const step = Number(speedStepSelect.value);
  writeSettings((s) => {
    s.speedStep = SPEED_STEPS.indexOf(step) >= 0 ? step : DEFAULT_SPEED_STEP;
  });
});

// Patch 3: the speed hotkeys. Click a box to arm it, then the next real key is
// the shortcut. Escape cancels, Backspace/Delete puts the default back.
speedKeyCaps.forEach(([el]) => {
  if (!el) return;
  el.addEventListener("click", () => {
    if (capturingCap === el) stopCapture();
    else startCapture(el);
  });
});

// One document listener, because the armed box owns the whole keyboard while it
// is armed (including Tab and Enter — otherwise arming a box and pressing Tab
// would bind nothing and move focus instead).
document.addEventListener(
  "keydown",
  (e) => {
    if (!capturingCap) return;
    e.preventDefault();
    e.stopPropagation();
    // Mid-IME composition: the key is "Process", not a face anybody could press
    // again. Wait it out (parity with content.js, which ignores the same thing).
    if (e.isComposing || e.keyCode === 229) return;
    const key = e.key;
    // A bare modifier press is the user reaching for a combination — wait for
    // the key it modifies rather than binding "Shift".
    if (
      key === "Shift" ||
      key === "Control" ||
      key === "Alt" ||
      key === "Meta" ||
      key === "AltGraph"
    )
      return;
    // Same modifier rule as content.js, AltGr included: on QWERTZ/AZERTY the
    // bracket keys ARE AltGr presses, and a box that refused them could never
    // bind the very defaults those keyboards ship with. (Kept in sync there.)
    if (!speedKeyModifiersOk(e)) return;
    // A key we refuse to bind leaves the box ARMED, exactly like the modifier
    // refusal — the user just presses another one. Space and YouTube's own
    // player keys stay bindable: taking one of those over is a deliberate
    // choice, and suppress-on-fire is the designed behaviour.
    if (key !== "Escape" && key !== "Backspace" && key !== "Delete" && !isBindableKey(key))
      return;
    if (key === "Escape") {
      stopCapture();
      return;
    }
    const cap = capturingCap;
    const field = cap === speedKeyCaps[1][0] ? "speedKeyUp" : "speedKeyDown";
    const other = field === "speedKeyUp" ? "speedKeyDown" : "speedKeyUp";
    const fallback =
      field === "speedKeyUp" ? DEFAULT_SPEED_KEY_UP : DEFAULT_SPEED_KEY_DOWN;
    const otherFallback =
      field === "speedKeyUp" ? DEFAULT_SPEED_KEY_DOWN : DEFAULT_SPEED_KEY_UP;
    // Backspace / Delete put this box's default back; anything else binds the
    // key that was pressed. Both go through the SAME collision rule below — a
    // reset that landed on the other box's key would otherwise leave two boxes
    // holding one key, and content.js would silently let "up" win.
    const next = key === "Backspace" || key === "Delete" ? fallback : key;
    writeSettings((s) => {
      // Taking the key the OTHER shortcut holds SWAPS them. A swap is the only
      // outcome that leaves both boxes bound and needs no error message.
      if (readSpeedKey(s, other, otherFallback) === next)
        s[other] = readSpeedKey(s, field, fallback);
      s[field] = next;
    });
    stopCapture();
  },
  true
);

// Clicking anywhere else disarms (the click that armed it is the one exception).
document.addEventListener("click", (e) => {
  if (!capturingCap) return;
  if (capturingCap.contains(e.target)) return;
  stopCapture();
});

// Unblock: read-modify-write the blocklist (delete the key).
blockedList.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-unblock]");
  if (!btn) return;
  const key = btn.dataset.unblock;
  writeSync(BLOCKED_KEY, (b) => {
    delete b[key];
  });
});

// Keep the popup honest if settings change elsewhere (another tab, content.js).
// Re-read rather than paint from newValue: the blocklist can live in its own key
// or (until content.js has moved it) inside `settings`.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && SYNC_KEYS.some((k) => changes[k])) render();
});
