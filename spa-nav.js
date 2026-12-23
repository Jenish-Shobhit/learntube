(() => {
  function endpointFor(path) {
    if (typeof path !== "string" || path[0] !== "/" || path[1] === "/") return null;
    let u;
    try {
      u = new URL(path, location.origin);
    } catch (_) {
      return null;
    }
    if (u.origin !== location.origin) return null;
    const url = u.pathname + u.search;
    if (url === "/") {
      return {
        commandMetadata: {
          webCommandMetadata: {
            url,
            webPageType: "WEB_PAGE_TYPE_BROWSE",
            rootVe: 3854,
            apiUrl: "/youtubei/v1/browse",
          },
        },
        browseEndpoint: { browseId: "FEwhat_to_watch" },
      };
    }
    if (u.pathname !== "/watch") return null;
    const q = u.searchParams;
    const keys = [...q.keys()];
    if (keys.some((k) => k !== "v" && k !== "list") || new Set(keys).size !== keys.length)
      return null;
    const videoId = q.get("v");
    const playlistId = q.get("list");
    if (!/^[\w-]{11}$/.test(videoId || "")) return null;
    if (playlistId !== null && !/^[\w-]+$/.test(playlistId)) return null;
    const watchEndpoint = { videoId };
    if (playlistId) watchEndpoint.playlistId = playlistId;
    return {
      commandMetadata: {
        webCommandMetadata: { url, webPageType: "WEB_PAGE_TYPE_WATCH", rootVe: 3832 },
      },
      watchEndpoint,
    };
  }

  const NO_MINIPLAYER_FLAG = "web_watch_disable_playlist_auto_miniplayer";
  const STALE_MS = 10000;
  const CLOSE_WATCH_MS = 3000;
  let holders = 0;
  let original = null;

  function homeWithoutMiniplayer(app) {
    const cfg = window.ytcfg;
    const flags = cfg && typeof cfg.get === "function" && cfg.get("EXPERIMENT_FLAGS");
    let held = !!flags && typeof flags === "object";
    if (held) {
      if (holders++ === 0)
        original = { flags, had: NO_MINIPLAYER_FLAG in flags, prev: flags[NO_MINIPLAYER_FLAG] };
      flags[NO_MINIPLAYER_FLAG] = true;
    }
    const giveBack = () => {
      if (!held) return;
      held = false;
      if (--holders) return;
      if (original.had) original.flags[NO_MINIPLAYER_FLAG] = original.prev;
      else delete original.flags[NO_MINIPLAYER_FLAG];
      original = null;
    };
    setTimeout(giveBack, STALE_MS);
    window.addEventListener(
      "yt-navigate-finish",
      () => {
        giveBack();
        if (location.pathname !== "/") return;
        const until = Date.now() + CLOSE_WATCH_MS;
        const stop = () => {
          clearInterval(closer);
          window.removeEventListener("yt-navigate-start", stop);
        };
        const closer = setInterval(() => {
          if (Date.now() > until) stop();
          else if (app.hasAttribute("miniplayer-is-active")) {
            const close = document.querySelector("ytd-miniplayer .ytp-miniplayer-close-button");
            if (close) close.click();
          }
        }, 100);
        window.addEventListener("yt-navigate-start", stop);
      },
      { once: true }
    );
  }

  const ASKED = "data-ytr-ask";
  const AVATAR_ENDPOINT = [
    "lockupMetadataViewModel",
    "image",
    "decoratedAvatarViewModel",
    "rendererContext",
    "commandContext",
    "onTap",
    "innertubeCommand",
    "browseEndpoint",
  ];
  const SEARCH_DEPTH = 10;
  const SEARCH_READS = 1000;
  const CHANNEL_ID = /^UC[\w-]{22}$/;

  function isObject(v) {
    return v !== null && typeof v === "object";
  }

  function channelOf(endpoint) {
    if (!isObject(endpoint)) return null;
    const id = endpoint.browseId;
    if (typeof id !== "string" || !CHANNEL_ID.test(id)) return null;
    const base = endpoint.canonicalBaseUrl;
    return { id, base: typeof base === "string" && base.length <= 200 ? base : null };
  }

  function avatarChannel(metadata) {
    let v = metadata;
    for (const key of AVATAR_ENDPOINT) v = isObject(v) ? v[key] : undefined;
    return channelOf(v);
  }

  function firstChannel(metadata) {
    let level = isObject(metadata) ? [metadata] : [];
    let reads = 0;
    for (let depth = 0; depth < SEARCH_DEPTH && level.length; depth++) {
      const next = [];
      for (const o of level) {
        for (const key of Object.keys(o)) {
          if (++reads > SEARCH_READS) return null;
          const v = o[key];
          if (!isObject(v)) continue;
          const channel = key === "browseEndpoint" ? channelOf(v) : null;
          if (channel) return channel;
          next.push(v);
        }
      }
      level = next;
    }
    return null;
  }

  function answerChannel(row) {
    try {
      const vid = row.getAttribute(ASKED);
      const props = row.rawProps;
      if (!vid || !isObject(props) || typeof props.data !== "function") return;
      const data = props.data();
      if (!isObject(data) || data.contentId !== vid) return;
      const metadata = data.metadata;
      const channel = avatarChannel(metadata) || firstChannel(metadata);
      if (!channel) {
        if (isObject(metadata) && Object.keys(metadata).length) row.setAttribute("data-ytr-ask-none", "");
        return;
      }
      row.setAttribute("data-ytr-ask-id", channel.id);
      if (channel.base) row.setAttribute("data-ytr-ask-handle", channel.base);
    } catch (_) {}
  }

  document.addEventListener("yt-rework:channels", () => {
    for (const row of document.querySelectorAll("yt-lockup-view-model[" + ASKED + "]")) answerChannel(row);
  });

  const PAINT_WAIT_MS = 60;
  let waiting = null;

  function afterPaint(job) {
    waiting = job;
    const once = () => {
      if (waiting !== job) return;
      waiting = null;
      job();
    };
    requestAnimationFrame(() => setTimeout(once, 0));
    setTimeout(once, PAINT_WAIT_MS);
  }

  const forgetWaiting = () => {
    waiting = null;
  };
  window.addEventListener("yt-navigate-start", forgetWaiting);
  window.addEventListener("popstate", forgetWaiting);

  document.addEventListener("yt-rework:navigate", (e) => {
    const app = document.querySelector("ytd-app");
    const endpoint = app && endpointFor(e.detail);
    if (!endpoint) return;
    e.preventDefault();
    afterPaint(() => {
      if (endpoint.browseEndpoint && location.pathname === "/watch") homeWithoutMiniplayer(app);
      app.dispatchEvent(
        new CustomEvent("yt-navigate", {
          bubbles: true,
          composed: true,
          detail: { endpoint },
        })
      );
    });
  });
})();
