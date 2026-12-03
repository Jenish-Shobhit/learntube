const EXT_URL = /^chrome-extension:\/\/([a-p]{32})\//;
const RENDER_EVENTS = new Set(["UpdateLayoutTree", "Layout", "PrePaint", "Paint", "Layerize"]);
const EXT_EVENTS = new Set(["FunctionCall", "EvaluateScript", "v8.compile"]);
const LONG_TASK_US = 50_000;

const extIdOf = (url) => {
  const m = EXT_URL.exec(url || "");
  return m ? m[1] : null;
};

function coveredUs(intervals) {
  if (!intervals.length) return 0;
  const xs = intervals.slice().sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [s, e] = xs[0];
  for (let i = 1; i < xs.length; i++) {
    const [a, b] = xs[i];
    if (a > e) {
      total += e - s;
      s = a;
      e = b;
    } else if (b > e) e = b;
  }
  return total + (e - s);
}

function profileSamples(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const memo = new Map();
  const frameInfo = (id) => {
    if (memo.has(id)) return memo.get(id);
    const n = byId.get(id);
    const up = parent.has(id) ? frameInfo(parent.get(id)) : { ext: null, stack: [] };
    const own = extIdOf(n.callFrame.url);
    const key = frameKey(n.callFrame);
    const r = {
      ext: own || up.ext,
      stack: own ? [key].concat(up.stack) : up.stack,
      leaf: key,
    };
    memo.set(id, r);
    return r;
  };
  const out = [];
  let t = profile.startTime;
  const ts = profile.timeDeltas.map((d) => (t += d));
  for (let i = 0; i < profile.samples.length; i++) {
    const dur = i + 1 < ts.length ? ts[i + 1] - ts[i] : 0;
    const s = frameInfo(profile.samples[i]);
    out.push({ ts: ts[i], dur, ext: s.ext, stack: s.stack, leaf: s.leaf });
  }
  return out;
}

function frameKey(cf) {
  const file = cf.url ? cf.url.replace(EXT_URL, "") : "";
  const name = cf.functionName || "(anonymous)";
  return file ? `${name} ${file}:${cf.lineNumber + 1}` : `${name} (native)`;
}

function findPage(events, url) {
  const nav = events.find(
    (e) => e.name === "navigationStart" && e.args && e.args.data && e.args.data.documentLoaderURL === url
  );
  return nav ? { pid: nav.pid, tid: nav.tid, navTs: nav.ts } : null;
}

export function analyzeRun({ events, profile, url, expected, batches }) {
  const problems = [];
  const page = findPage(events, url);
  if (!page) return { valid: false, problems: [`no navigationStart for ${url} in the trace`] };
  const main = events.filter((e) => e.pid === page.pid && e.tid === page.tid);
  const marks = {};
  for (const e of events)
    if (e.pid === page.pid && typeof e.name === "string" && e.name.startsWith("bench:") && marks[e.name] === undefined)
      marks[e.name] = e.ts;

  const windows = [{ name: "load", from: page.navTs, to: marks["bench:load-quiet"] }];
  for (let k = 0; k < batches; k++)
    windows.push({ name: `batch${k + 1}`, from: marks[`bench:batch-${k + 1}`], to: marks[`bench:batch-${k + 1}-quiet`] });
  for (const w of windows) if (!(w.from < w.to)) problems.push(`window ${w.name} has no marks`);
  if (problems.length) return { valid: false, problems };

  const samples = profileSamples(profile);
  const seen = new Set();
  for (const s of samples) if (s.ext) seen.add(s.ext);
  for (const e of main) {
    const id = EXT_EVENTS.has(e.name) && e.args && e.args.data ? extIdOf(e.args.data.url) : null;
    if (id) seen.add(id);
  }
  for (const id of seen) if (id !== expected) problems.push(`script from another extension (${id}) ran`);
  if (expected) {
    const injected = main.find(
      (e) => e.name === "EvaluateScript" && extIdOf(e.args && e.args.data && e.args.data.url) === expected
    );
    if (!injected) problems.push("the extension's content script never ran");
    else if (profile.startTime > injected.ts)
      problems.push("the CPU profile started after the content script ran");
  }

  const hotSelf = new Map();
  const hotIncl = new Map();
  const result = windows.map((w) => measureWindow(w, main, samples, events, page, expected, hotSelf, hotIncl));
  const [load, ...batchResults] = result;
  const fcp = events.find((e) => e.name === "firstContentfulPaint" && e.pid === page.pid && e.ts >= page.navTs);
  load.fcpMs = fcp ? (fcp.ts - page.navTs) / 1e3 : null;
  const top = (m) =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 25)
      .map(([k, us]) => [k, us / 1e3]);
  return {
    valid: problems.length === 0,
    problems,
    load,
    batches: batchResults,
    hot: { self: top(hotSelf), inclusive: top(hotIncl) },
  };
}

function measureWindow(w, main, samples, events, page, expected, hotSelf, hotIncl) {
  const inW = (ts) => ts >= w.from && ts <= w.to;
  const activity = [];
  let extUs = 0;
  for (const s of samples) {
    if (!s.ext || !inW(s.ts)) continue;
    extUs += s.dur;
    activity.push([s.ts, s.ts + s.dur]);
    hotSelf.set(s.leaf, (hotSelf.get(s.leaf) || 0) + s.dur);
    for (const k of new Set(s.stack)) hotIncl.set(k, (hotIncl.get(k) || 0) + s.dur);
  }
  const style = [];
  const layout = [];
  const render = [];
  let longTasks = 0;
  let tbtUs = 0;
  let extLongTasks = 0;
  const tasks = [];
  for (const e of main) {
    if (e.ph !== "X" || !inW(e.ts)) continue;
    const end = e.ts + (e.dur || 0);
    if (e.name === "UpdateLayoutTree") style.push([e.ts, end]);
    else if (e.name === "Layout") layout.push([e.ts, end]);
    if (RENDER_EVENTS.has(e.name)) {
      render.push([e.ts, end]);
      activity.push([e.ts, end]);
    }
    if (EXT_EVENTS.has(e.name) && e.args && e.args.data && extIdOf(e.args.data.url)) activity.push([e.ts, end]);
    if (e.name === "RunTask" && e.dur > LONG_TASK_US) tasks.push([e.ts, end]);
  }
  for (const [a, b] of tasks) {
    longTasks++;
    tbtUs += b - a - LONG_TASK_US;
    if (samples.some((s) => s.ext && s.ts >= a && s.ts <= b)) extLongTasks++;
  }
  let storageCalls = 0;
  if (expected)
    for (const e of events)
      if (
        e.name === "NativeExtensionBindingsSystem::SendRequest" &&
        e.pid === page.pid &&
        inW(e.ts) &&
        e.args &&
        e.args.chrome_extension_id &&
        e.args.chrome_extension_id.extension_id === expected
      )
        storageCalls++;
  let last = w.from;
  let maxGap = 0;
  activity.sort((a, b) => a[0] - b[0]);
  for (const [a, b] of activity) {
    if (a - last > maxGap && last > w.from) maxGap = a - last;
    if (b > last) last = b;
  }
  const styleUs = coveredUs(style);
  const layoutUs = coveredUs(layout);
  return {
    settleMs: (Math.min(last, w.to) - w.from) / 1e3,
    extScriptMs: extUs / 1e3,
    styleMs: styleUs / 1e3,
    layoutMs: layoutUs / 1e3,
    styleLayoutMs: coveredUs(style.concat(layout)) / 1e3,
    renderMs: coveredUs(render) / 1e3,
    storageCalls,
    longTasks,
    tbtMs: tbtUs / 1e3,
    extLongTasks,
    maxGapMs: maxGap / 1e3,
    windowMs: (w.to - w.from) / 1e3,
  };
}

export function quantile(xs, q) {
  const s = xs.filter((x) => typeof x === "number" && isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export function summarize(xs) {
  const v = xs.filter((x) => typeof x === "number" && isFinite(x));
  if (!v.length) return null;
  return {
    n: v.length,
    median: quantile(v, 0.5),
    q1: quantile(v, 0.25),
    q3: quantile(v, 0.75),
    min: Math.min(...v),
    max: Math.max(...v),
    mean: v.reduce((a, b) => a + b, 0) / v.length,
  };
}

export function slope(ys) {
  const n = ys.length;
  if (n < 2) return null;
  const mx = (n + 1) / 2;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  ys.forEach((y, i) => {
    num += (i + 1 - mx) * (y - my);
    den += (i + 1 - mx) ** 2;
  });
  return num / den;
}

export function mannWhitney(a, b) {
  const xs = a.filter(isFinite);
  const ys = b.filter(isFinite);
  const n1 = xs.length;
  const n2 = ys.length;
  if (!n1 || !n2) return { p: 1, u: null };
  const all = xs.map((v) => [v, 0]).concat(ys.map((v) => [v, 1])).sort((p, q) => p[0] - q[0]);
  const ranks = new Array(all.length);
  let ties = 0;
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j + 1 < all.length && all[j + 1][0] === all[i][0]) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[k] = r;
    const t = j - i + 1;
    if (t > 1) ties += t * t * t - t;
    i = j + 1;
  }
  let r1 = 0;
  all.forEach((p, i) => {
    if (p[1] === 0) r1 += ranks[i];
  });
  const u1 = r1 - (n1 * (n1 + 1)) / 2;
  const u = Math.min(u1, n1 * n2 - u1);
  if (ties === 0 && n1 + n2 <= 40) return { p: Math.min(1, 2 * exactUCdf(u, n1, n2)), u: u1 };
  const mu = (n1 * n2) / 2;
  const n = n1 + n2;
  const sigma = Math.sqrt(((n1 * n2) / 12) * (n + 1 - ties / (n * (n - 1))));
  if (sigma === 0) return { p: 1, u: u1 };
  const z = (Math.abs(u1 - mu) - 0.5) / sigma;
  return { p: Math.min(1, 2 * (1 - normalCdf(z))), u: u1 };
}

function exactUCdf(u, n1, n2) {
  const max = n1 * n2;
  const memo = new Map();
  const count = (i, j, k) => {
    if (k < 0) return 0;
    if (i === 0 || j === 0) return k === 0 ? 1 : 0;
    const key = `${i},${j},${k}`;
    if (memo.has(key)) return memo.get(key);
    const v = count(i - 1, j, k - j) + count(i, j - 1, k);
    memo.set(key, v);
    return v;
  };
  let total = 0;
  let below = 0;
  for (let k = 0; k <= max; k++) {
    const c = count(n1, n2, k);
    total += c;
    if (k <= u) below += c;
  }
  return below / total;
}

function normalCdf(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
      Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}
