// Runs at document_start in the PAGE's own world ("world": "MAIN"), next to
// YouTube's code, where content.js (an isolated world) can't reach. YouTube's
// router follows only the anchors YouTube rendered; LearnTube's own links
// (Continue, Resume, lecture rows, the focus strip's Back / Previous / Next /
// Up next) were therefore full page loads. content.js now asks for the in-app
// hop instead: it dispatches "yt-rework:navigate" on document with the target
// path as a STRING detail (an object detail does not cross from the isolated
// world; a string does). This file turns that path into the same endpoint
// YouTube's own links carry and hands it to ytd-app as yt-navigate, exactly
// what YouTube's own anchors do, so it gives page scripts nothing they couldn't
// already do. Calling preventDefault() on our event is the ack: content.js
// reads it back as dispatchEvent() === false, and without it lets the browser
// follow the link as before. No globals and no work until that event arrives;
// the only state is the miniplayer flag hold below.
(() => {
  // The two routes LearnTube's same-tab links point at, in the shapes YouTube's
  // own data uses (live, 2026-10): a /playlist row's
  // commandMetadata.webCommandMetadata {url, webPageType WEB_PAGE_TYPE_WATCH,
  // rootVe 3832} + watchEndpoint {videoId, playlistId}, and the masthead
  // logo's {url "/", WEB_PAGE_TYPE_BROWSE, rootVe 3854, apiUrl} + browseEndpoint
  // FEwhat_to_watch. Anything else — another path, any other or repeated query
  // param, a malformed id — gets no endpoint, so it stays an ordinary load.
  function endpointFor(path) {
    if (typeof path !== "string" || path[0] !== "/" || path[1] === "/") return null;
    let u;
    try {
      u = new URL(path, location.origin); // "/\host" parses as another origin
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

  // "‹ Back to <topic>" is LearnTube's only same-tab link home, and it leaves a
  // lecture: a /watch page with a playlist. On exactly that hop YouTube opens
  // its miniplayer by itself (a watch page whose watchEndpoint carries a
  // playlistId counts as a "playlist watch page activation") and the lecture
  // plays on over the course, where the full page load this hop replaces
  // stopped it. So for OUR hop home only, YouTube's own kill switch for that
  // activation is set and handed back at yt-navigate-finish, by which point the
  // decision is made (measured: no miniplayer frame, the player stopped, and
  // the user's own logo hop straight after still gets YouTube's miniplayer).
  // A hop that never finishes hands it back after STALE_MS. Should YouTube ever
  // retire the flag, the miniplayer it opens for this hop is closed with the
  // player's own Close button (the user's own path; ~0.25 s on screen,
  // measured), watched for CLOSE_WATCH_MS once the hop has landed home, or
  // until the next navigation starts, whichever comes first.
  // v1.2.28: hops can overlap (a second Back before the first has landed), and
  // each used to save the flag as it found it — the second saved the first's
  // temporary `true`, restored it last, and left YouTube's own miniplayer off
  // until a reload. Overlapping hops now share ONE hold: the first records the
  // flag as YouTube had it, the last to hand back restores exactly that.
  const NO_MINIPLAYER_FLAG = "web_watch_disable_playlist_auto_miniplayer";
  const STALE_MS = 10000;
  const CLOSE_WATCH_MS = 3000;
  let holders = 0; // hops currently holding the flag
  let original = null; // { flags, had, prev } — as found by the first of them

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
      if (--holders) return; // another hop still holds it
      if (original.had) original.flags[NO_MINIPLAYER_FLAG] = original.prev;
      else delete original.flags[NO_MINIPLAYER_FLAG];
      original = null;
    };
    setTimeout(giveBack, STALE_MS);
    window.addEventListener(
      "yt-navigate-finish",
      () => {
        giveBack();
        if (location.pathname !== "/") return; // superseded by another hop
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
        // Any navigation after our landing is not ours: a miniplayer it opens
        // (the user's own, e.g. the logo from a lecture) is never touched.
        window.addEventListener("yt-navigate-start", stop);
      },
      { once: true }
    );
  }

  document.addEventListener("yt-rework:navigate", (e) => {
    const app = document.querySelector("ytd-app");
    const endpoint = app && endpointFor(e.detail);
    if (!endpoint) return; // no ack -> content.js leaves the click to the browser
    e.preventDefault();
    if (endpoint.browseEndpoint && location.pathname === "/watch") homeWithoutMiniplayer(app);
    app.dispatchEvent(
      new CustomEvent("yt-navigate", {
        bubbles: true,
        composed: true,
        detail: { endpoint },
      })
    );
  });
})();
