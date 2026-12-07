function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ID_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
function videoId(ns, n) {
  let x = (Math.imul(ns + 1, 0x9e3779b1) ^ Math.imul(n + 7, 0x85ebca6b)) >>> 0;
  let y = (Math.imul(n + 1, 0xc2b2ae35) + ns * 977) >>> 0;
  let s = "";
  for (let i = 0; i < 11; i++) {
    const v = i < 6 ? x : y;
    s += ID_CHARS[(v >>> ((i % 6) * 5)) & 63];
    if (i === 5) x = (x * 31 + n) >>> 0;
  }
  return s;
}
function playlistId(n) {
  return "PLbench" + String(n).padStart(4, "0") + videoId(900 + n, n) + videoId(901 + n, n).slice(0, 12);
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

const WORDS_A = ["Quiet", "Deep", "Practical", "Applied", "Visual", "Gentle", "Rigorous", "Modern", "Classic", "Open", "Little", "Patient"];
const WORDS_B = ["Math", "Code", "Physics", "History", "Lab", "Lectures", "Systems", "Notes", "Academy", "Studio", "Theory", "Workshop"];
const TOPIC_WORDS = [
  "linear algebra", "eigenvalues", "compilers", "type systems", "thermodynamics", "the French revolution",
  "neural networks", "probability", "operating systems", "graph theory", "organic chemistry", "music theory",
  "databases", "topology", "statistics", "distributed systems", "electromagnetism", "category theory",
];
const TITLE_FORMS = [
  (t, n) => `Lecture ${n}: An introduction to ${t}`,
  (t) => `Why ${t} works (and when it doesn't)`,
  (t, n) => `${t[0].toUpperCase() + t.slice(1)} explained in ${8 + (n % 50)} minutes`,
  (t) => `The intuition behind ${t} — a visual walkthrough`,
  (t, n) => `Problem set ${n % 12 + 1} solutions: ${t}`,
  (t) => `I tried to learn ${t} in a week. Here is what happened`,
];

export const CHANNELS = Array.from({ length: 80 }, (_, i) => {
  const name = `${WORDS_A[i % WORDS_A.length]} ${WORDS_B[(i * 7) % WORDS_B.length]}${i >= 12 ? " " + i : ""}`;
  return { name, handle: "@" + name.toLowerCase().replace(/[^a-z0-9]+/g, ""), id: "UCbenchchannel" + String(i).padStart(10, "0") };
});
const SUBSCRIBED = 60;
const BLOCKED_CHANNELS = [61, 64, 67, 70, 73];
const STARRED = Array.from({ length: 20 }, (_, i) => [i * 3, (i % 5) + 1]);

function makeVideo(r, ns, n, channel) {
  const topic = TOPIC_WORDS[Math.floor(r() * TOPIC_WORDS.length)];
  const title = TITLE_FORMS[Math.floor(r() * TITLE_FORMS.length)](topic, n + 1);
  const mins = 3 + Math.floor(r() * 55);
  const secs = Math.floor(r() * 60);
  return {
    id: videoId(ns, n),
    title,
    duration: `${mins}:${String(secs).padStart(2, "0")}`,
    channel: CHANNELS[channel],
    views: `${1 + Math.floor(r() * 900)}K views`,
    age: `${1 + Math.floor(r() * 23)} hours ago`,
  };
}

const KEBAB_PATH = "M12 4a2 2 0 100 4 2 2 0 000-4Zm0 6a2 2 0 100 4 2 2 0 000-4Zm0 6a2 2 0 100 4 2 2 0 000-4Z";
const icon = (d) =>
  `<span class="ytIconWrapperHost" style="width: 24px; height: 24px;"><span class="yt-icon-shape ytSpecIconShapeHost"><div style="width: 100%; height: 100%; display: block; fill: currentcolor;"><svg height="24" viewBox="0 0 24 24" width="24" focusable="false" aria-hidden="true"><path d="${d}"></path></svg></div></span></span>`;
const kebab = () =>
  `<button-view-model class="yt-spec-button-view-model"><button class="yt-spec-button-shape-next yt-spec-button-shape-next--text yt-spec-button-shape-next--mono yt-spec-button-shape-next--size-m yt-spec-button-shape-next--icon-button" aria-label="More actions"><div aria-hidden="true" class="yt-spec-button-shape-next__icon">${icon(KEBAB_PATH)}</div><yt-touch-feedback-shape aria-hidden="true" class="yt-spec-touch-feedback-shape yt-spec-touch-feedback-shape--touch-response"><div class="yt-spec-touch-feedback-shape__stroke"></div><div class="yt-spec-touch-feedback-shape__fill"></div></yt-touch-feedback-shape></button></button-view-model>`;
const button = (label) =>
  `<button-view-model class="yt-spec-button-view-model"><button class="yt-spec-button-shape-next yt-spec-button-shape-next--tonal yt-spec-button-shape-next--mono yt-spec-button-shape-next--size-m" aria-label="${esc(label)}"><div class="yt-spec-button-shape-next__button-text-content">${esc(label)}</div><yt-touch-feedback-shape aria-hidden="true" class="yt-spec-touch-feedback-shape"><div class="yt-spec-touch-feedback-shape__fill"></div></yt-touch-feedback-shape></button></button-view-model>`;

function lockup(v, { href, horizontal = false, progress = 0, channelLink = true, avatar = true }) {
  const bar = progress
    ? `<yt-thumbnail-overlay-progress-bar-view-model class="ytThumbnailOverlayProgressBarHost ytThumbnailOverlayProgressBarHostLarge"><div class="ytThumbnailOverlayProgressBarHostWatchedProgressBar ytThumbnailOverlayProgressBarHostUseLegacyBar"><div class="ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment" style="width: ${Math.round(progress * 100)}%;"></div></div></yt-thumbnail-overlay-progress-bar-view-model>`
    : "";
  const byChannel = channelLink
    ? `<a class="yt-core-attributed-string__link yt-core-attributed-string__link--call-to-action-color yt-core-attributed-string--link-inherit-color" tabindex="0" href="/${esc(v.channel.handle)}" force-new-state="true">${esc(v.channel.name)}</a>`
    : `${esc(v.channel.name)} and 2 more`;
  return (
    `<yt-lockup-view-model class="ytd-rich-item-renderer lockup" data-vid="${v.id}" data-chid="${v.channel.id}" data-base="/${esc(v.channel.handle)}"><div class="yt-lockup-view-model yt-lockup-view-model--${horizontal ? "horizontal" : "vertical"} content-id-${v.id}">` +
    `<a href="${esc(href)}" class="yt-lockup-view-model__content-image" aria-hidden="true" tabindex="-1"><yt-thumbnail-view-model class="ytThumbnailViewModelAspectRatio16By9 ytThumbnailViewModelLarge"><div class="ytThumbnailViewModelImage"><img class="ytCoreImageHost ytCoreImageFillParentHeight ytCoreImageFillParentWidth ytCoreImageContentModeScaleAspectFill ytCoreImageLoaded" alt=""></div>` +
    `<yt-thumbnail-overlay-badge-view-model class="ytThumbnailOverlayBadgeViewModelHost ytThumbnailOverlayBadgeViewModelBottomEnd"><yt-thumbnail-badge-view-model class="ytThumbnailBadgeViewModelHost"><badge-shape class="ytBadgeShapeHost ytBadgeShapeThumbnailDefault ytBadgeShapeThumbnailBadge" role="img" aria-label="${v.duration}"><div class="ytBadgeShapeText">${v.duration}</div></badge-shape></yt-thumbnail-badge-view-model></yt-thumbnail-overlay-badge-view-model>${bar}</yt-thumbnail-view-model></a>` +
    `<div class="yt-lockup-view-model__metadata"><yt-lockup-metadata-view-model class="yt-lockup-metadata-view-model yt-lockup-metadata-view-model--${horizontal ? "standard" : "vertical"}">` +
    (avatar
      ? `<div class="yt-lockup-metadata-view-model__avatar"><yt-decorated-avatar-view-model class="yt-decorated-avatar-view-model"><yt-avatar-shape class="yt-avatar-shape"><div class="yt-spec-avatar-shape yt-spec-avatar-shape--avatar-size-medium"><div class="yt-spec-avatar-shape__button yt-spec-avatar-shape__button--button-medium" role="button" aria-label="Go to channel"><img class="yt-core-image yt-spec-avatar-shape__image yt-core-image--fill-parent-height yt-core-image--fill-parent-width yt-core-image--content-mode-scale-to-fill yt-core-image--loaded" alt="" width="36"></div></div></yt-avatar-shape></yt-decorated-avatar-view-model></div>`
      : "") +
    `<div class="yt-lockup-metadata-view-model__text-container"><h3 class="yt-lockup-metadata-view-model__heading-reset" title="${esc(v.title)}"><a href="${esc(href)}" class="yt-lockup-metadata-view-model__title" aria-label="${esc(v.title)} ${v.duration}"><span class="yt-core-attributed-string yt-core-attributed-string--white-space-pre-wrap" role="text">${esc(v.title)}</span></a></h3>` +
    `<div class="yt-lockup-metadata-view-model__metadata"><yt-content-metadata-view-model class="yt-content-metadata-view-model yt-content-metadata-view-model--medium-text"><div class="yt-content-metadata-view-model__metadata-row"><span class="yt-core-attributed-string yt-content-metadata-view-model__metadata-text yt-core-attributed-string--white-space-pre-wrap yt-core-attributed-string--link-inherit-color" role="text">${byChannel}</span></div>` +
    `<div class="yt-content-metadata-view-model__metadata-row"><span class="yt-core-attributed-string yt-content-metadata-view-model__metadata-text" role="text">${v.views}</span><span class="yt-content-metadata-view-model__delimiter" aria-hidden="true"> • </span><span class="yt-core-attributed-string yt-content-metadata-view-model__metadata-text" role="text">${v.age}</span></div></yt-content-metadata-view-model></div></div>` +
    `<div class="yt-lockup-metadata-view-model__menu-button">${kebab()}</div></yt-lockup-metadata-view-model></div></div></yt-lockup-view-model>`
  );
}

const richItem = (inner) =>
  `<ytd-rich-item-renderer class="style-scope ytd-rich-grid-renderer" items-per-row="4" lockup="true" rendered-from-rich-grid><div id="content" class="style-scope ytd-rich-item-renderer">${inner}</div></ytd-rich-item-renderer>`;

const adItem = (n) =>
  richItem(
    `<ytd-ad-slot-renderer class="style-scope ytd-rich-item-renderer"><ad-slot-view-model><div class="ad-slot-view-model__content"><div class="ytwFeedAdMetadataViewModelHost"><a href="/redirect?ad=${n}" class="ad-link"><img alt=""><span class="ad-title">Sponsored: learn anything ${n}</span></a><badge-shape class="yt-badge-shape"><div class="yt-badge-shape__text">Sponsored</div></badge-shape>${button("Visit site")}</div></div></ad-slot-view-model></ytd-ad-slot-renderer>`
  );

function shortsShelf(r, ns) {
  const items = Array.from({ length: 10 }, (_, i) => {
    const v = makeVideo(r, ns, i, i % SUBSCRIBED);
    return richItem(
      `<ytm-shorts-lockup-view-model-v2 class="shortsLockupViewModelHostOutsideMetadata"><ytm-shorts-lockup-view-model class="shortsLockupViewModelHost"><a href="/shorts/${v.id}" class="shortsLockupViewModelHostEndpoint reel-item-endpoint"><div class="shortsLockupViewModelHostThumbnailContainer"><img class="ytCoreImageHost" alt=""></div></a><div class="shortsLockupViewModelHostOutsideMetadata"><h3 class="shortsLockupViewModelHostMetadataTitle"><a href="/shorts/${v.id}"><span class="yt-core-attributed-string" role="text">${esc(v.title)}</span></a></h3><div class="shortsLockupViewModelHostMetadataSubhead"><span class="yt-core-attributed-string" role="text">${v.views}</span></div></div></ytm-shorts-lockup-view-model></ytm-shorts-lockup-view-model-v2>`
    );
  }).join("");
  return `<ytd-rich-section-renderer class="style-scope ytd-rich-grid-renderer"><div id="content" class="style-scope ytd-rich-section-renderer"><ytd-rich-shelf-renderer is-shorts class="style-scope ytd-rich-section-renderer"><div id="dismissible" class="style-scope ytd-rich-shelf-renderer"><div id="rich-shelf-header-container"><h2 id="rich-shelf-header"><div id="title-container"><span id="title">Shorts</span></div></h2></div><div id="contents" class="style-scope ytd-rich-shelf-renderer">${items}</div></div></ytd-rich-shelf-renderer></div></ytd-rich-section-renderer>`;
}

const continuation = () =>
  `<ytd-continuation-item-renderer class="style-scope ytd-rich-grid-renderer"><tp-yt-paper-spinner-lite class="style-scope ytd-continuation-item-renderer" active></tp-yt-paper-spinner-lite></ytd-continuation-item-renderer>`;

const GUIDE_SHORTS_PATH = "m13.467 1.19-8 4.7a5 5 0 00-.255 8.46l.255.15-.255.15a5 5 0 105.29 8.49l8-4.7a5 5 0 00.255-8.46L18.502 9.82l.255-.15a5 5 0 10-5.29-8.48Z";
const CREATE_PATH = "M12 3a1 1 0 00-1 1v7H4a1 1 0 000 2h7v7a1 1 0 002 0v-7h7a1 1 0 000-2h-7V4a1 1 0 00-1-1Z";

function guideEntry(title, href, d) {
  return `<ytd-guide-entry-renderer class="style-scope ytd-guide-section-renderer"><a id="endpoint" class="yt-simple-endpoint style-scope ytd-guide-entry-renderer" tabindex="-1" role="link" title="${esc(title)}"${href ? ` href="${esc(href)}"` : ""}><tp-yt-paper-item role="link" class="style-scope ytd-guide-entry-renderer"><yt-icon class="guide-icon style-scope ytd-guide-entry-renderer">${icon(d || KEBAB_PATH)}</yt-icon><yt-formatted-string class="title style-scope ytd-guide-entry-renderer">${esc(title)}</yt-formatted-string></tp-yt-paper-item></a></ytd-guide-entry-renderer>`;
}

function shell({ title, page, guide = true }) {
  const subs = CHANNELS.slice(0, 30)
    .map((c) => guideEntry(c.name, "/" + c.handle))
    .join("");
  const guideHtml =
    `<tp-yt-app-drawer id="guide" class="style-scope ytd-app"${guide ? " opened persistent" : ""}><div id="contentContainer" class="style-scope tp-yt-app-drawer"><div id="guide-content" class="style-scope ytd-app"><ytd-guide-renderer id="guide-renderer" class="style-scope ytd-app"><div id="sections" class="style-scope ytd-guide-renderer">` +
    `<ytd-guide-section-renderer class="style-scope ytd-guide-renderer"><div id="items" class="style-scope ytd-guide-section-renderer">${guideEntry("Home", "/")}${guideEntry("Shorts", null, GUIDE_SHORTS_PATH)}${guideEntry("Subscriptions", "/feed/subscriptions")}</div></ytd-guide-section-renderer>` +
    `<ytd-guide-section-renderer class="style-scope ytd-guide-renderer"><h3 id="guide-section-title">Subscriptions</h3><div id="items" class="style-scope ytd-guide-section-renderer">${subs}</div></ytd-guide-section-renderer>` +
    `<ytd-guide-section-renderer class="style-scope ytd-guide-renderer"><div id="items" class="style-scope ytd-guide-section-renderer">${guideEntry("History", "/feed/history")}${guideEntry("Watch later", "/playlist?list=WL")}${guideEntry("Liked videos", "/playlist?list=LL")}</div></ytd-guide-section-renderer>` +
    `</div></ytd-guide-renderer></div></div></tp-yt-app-drawer>`;
  const mini =
    `<ytd-mini-guide-renderer class="style-scope ytd-app" role="navigation"><div id="items" class="style-scope ytd-mini-guide-renderer">` +
    ["Home:/", "Shorts:/shorts/", "Subscriptions:/feed/subscriptions", "You:/feed/you"]
      .map((e) => {
        const [t, h] = e.split(":");
        return `<ytd-mini-guide-entry-renderer class="style-scope ytd-mini-guide-renderer" role="tab"><a id="endpoint" class="yt-simple-endpoint style-scope ytd-mini-guide-entry-renderer" title="${t}" href="${h}"><yt-icon id="icon">${icon(t === "Shorts" ? GUIDE_SHORTS_PATH : KEBAB_PATH)}</yt-icon><span class="title style-scope ytd-mini-guide-entry-renderer">${t}</span></a></ytd-mini-guide-entry-renderer>`;
      })
      .join("") +
    `</div></ytd-mini-guide-renderer>`;
  const masthead =
    `<div id="masthead-container" class="style-scope ytd-app"><ytd-masthead id="masthead" logo-type="YOUTUBE_LOGO" slot="masthead" class="shell style-scope ytd-app"><div id="container" class="style-scope ytd-masthead">` +
    `<div id="start" class="style-scope ytd-masthead"><yt-icon-button id="guide-button" class="style-scope ytd-masthead"><button id="button" class="style-scope yt-icon-button" aria-label="Guide">${icon(KEBAB_PATH)}</button></yt-icon-button><ytd-topbar-logo-renderer id="logo" class="style-scope ytd-masthead"><a id="logo" class="yt-simple-endpoint style-scope ytd-topbar-logo-renderer" href="/" title="YouTube Home"><div class="style-scope ytd-topbar-logo-renderer"><ytd-logo class="style-scope ytd-topbar-logo-renderer"><yt-icon id="logo-icon" class="style-scope ytd-logo"><span class="yt-icon-shape"><div style="width: 100%; height: 100%; fill: currentcolor;"><svg viewBox="0 0 93 20" focusable="false" aria-hidden="true" style="width: 93px; height: 20px;"><path d="M14.48 20C14.48 20 23.57 20 25.82 19.4C27.09 19.06 28.05 18.08 28.38 16.87C29 14.65 29 9.98 29 9.98Z"></path></svg></div></span></yt-icon></ytd-logo></div></a><span id="country-code" class="style-scope ytd-topbar-logo-renderer">GB</span></ytd-topbar-logo-renderer></div>` +
    `<div id="center" class="style-scope ytd-masthead"><yt-searchbox class="ytSearchboxComponentHost" role="search"><form class="ytSearchboxComponentSearchForm" action="/results"><div class="ytSearchboxComponentInputBox"><input class="ytSearchboxComponentInput" name="search_query" placeholder="Search" autocomplete="off"></div></form><button class="ytSearchboxComponentSearchButton" aria-label="Search">${icon(KEBAB_PATH)}</button></yt-searchbox></div>` +
    `<div id="end" class="style-scope ytd-masthead"><div id="buttons" class="style-scope ytd-masthead"><ytd-button-renderer class="style-scope ytd-masthead"><yt-button-shape><button class="yt-spec-button-shape-next yt-spec-button-shape-next--tonal" aria-label="Create"><div class="yt-spec-button-shape-next__icon">${icon(CREATE_PATH)}</div><div class="yt-spec-button-shape-next__button-text-content">Create</div></button></yt-button-shape></ytd-button-renderer><ytd-notification-topbar-button-renderer class="style-scope ytd-masthead"><yt-icon-button id="button"><button aria-label="Notifications">${icon(KEBAB_PATH)}</button></yt-icon-button></ytd-notification-topbar-button-renderer><ytd-topbar-menu-button-renderer class="style-scope ytd-masthead"><button id="avatar-btn" aria-label="Account menu"><img alt="" width="32"></button></ytd-topbar-menu-button-renderer></div></div>` +
    `</div></ytd-masthead></div>`;
  return (
    `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PAGE_CSS}</style>${ROW_DATA}</head><body>` +
    `<ytd-app${guide ? " guide-persistent-and-visible" : ""}><div id="content" class="style-scope ytd-app">${masthead}<div id="frosted-glass" class="with-chipbar style-scope ytd-app"></div>${guideHtml}${mini}` +
    `<ytd-page-manager id="page-manager" class="style-scope ytd-app">${page}</ytd-page-manager></div>` +
    `<ytd-popup-container class="style-scope ytd-app"></ytd-popup-container></ytd-app>${NAVIGATE_FINISH}</body></html>`
  );
}

const ROW_DATA =
  "<script>Object.defineProperty(HTMLElement.prototype, 'rawProps', { configurable: true, get() { const d = this.dataset;" +
  " if (!d.chid) return undefined; const browseEndpoint = { browseId: d.chid, canonicalBaseUrl: d.base };" +
  " return { data: () => ({ contentId: d.vid, metadata: { lockupMetadataViewModel: { image: { decoratedAvatarViewModel:" +
  " { rendererContext: { commandContext: { onTap: { innertubeCommand: { browseEndpoint } } } } } } } } }) }; } });</script>";

const NAVIGATE_FINISH =
  '<script>document.querySelector("ytd-app").dispatchEvent(new CustomEvent("yt-navigate-finish", { bubbles: true, composed: true }));</script>';

const PAGE_CSS = `
html{font-size:10px;font-family:Roboto,Arial,sans-serif;background:#fff;color:#0f0f0f}
body{margin:0;font-size:1.4rem}
ytd-app,ytd-page-manager,ytd-browse,ytd-two-column-browse-results-renderer,ytd-rich-grid-renderer,ytd-rich-item-renderer,ytd-rich-section-renderer,ytd-rich-shelf-renderer,yt-lockup-view-model,yt-lockup-metadata-view-model,yt-content-metadata-view-model,ytd-watch-flexy,ytd-watch-metadata,ytd-section-list-renderer,ytd-item-section-renderer,ytd-playlist-video-list-renderer,ytd-playlist-panel-renderer,ytd-playlist-panel-video-renderer,ytd-watch-next-secondary-results-renderer,ytd-comments,ytd-comment-thread-renderer,ytd-guide-renderer,ytd-guide-section-renderer,ytd-guide-entry-renderer,ytd-masthead,yt-page-header-view-model,yt-page-header-renderer,ytd-feed-filter-chip-bar-renderer,ytd-engagement-panel-section-list-renderer,ytd-ad-slot-renderer,ad-slot-view-model,ytd-continuation-item-renderer{display:block}
[hidden]{display:none!important}
#masthead-container{position:fixed;top:0;left:0;right:0;height:56px;z-index:2020;background:#fff}
ytd-masthead #container{display:flex;align-items:center;justify-content:space-between;height:56px;padding:0 16px}
#start,#end,#buttons{display:flex;align-items:center;gap:8px}
yt-searchbox{display:flex;width:540px;border:1px solid #ccc;border-radius:40px;overflow:hidden}
yt-searchbox input{flex:1;border:0;padding:0 16px;height:38px;font-size:1.6rem}
tp-yt-app-drawer{display:none}
tp-yt-app-drawer[opened]{display:block;position:fixed;top:56px;left:0;bottom:0;width:240px;overflow-y:auto}
ytd-guide-entry-renderer a{display:flex;align-items:center;gap:24px;height:40px;padding:0 12px;color:inherit;text-decoration:none}
ytd-mini-guide-renderer{display:none}
ytd-page-manager{margin-top:56px}
ytd-app[guide-persistent-and-visible] ytd-page-manager{margin-left:240px}
ytd-rich-grid-renderer #contents{display:flex;flex-wrap:wrap;padding:0 16px}
ytd-rich-grid-renderer > #contents > ytd-rich-item-renderer{width:calc(25% - 16px);margin:0 8px 40px}
ytd-rich-section-renderer,ytd-continuation-item-renderer{width:100%}
ytd-rich-shelf-renderer #contents{display:flex;overflow:hidden;gap:8px}
ytd-rich-shelf-renderer ytd-rich-item-renderer{width:200px;flex:none}
.yt-lockup-view-model--vertical{display:flex;flex-direction:column}
.yt-lockup-view-model--horizontal{display:flex;gap:8px}
.yt-lockup-view-model--horizontal .yt-lockup-view-model__content-image{width:168px;flex:none}
yt-thumbnail-view-model{display:block;position:relative;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#e5e5e5}
yt-thumbnail-view-model img,.shortsLockupViewModelHostThumbnailContainer img{width:100%;height:100%;display:block}
.shortsLockupViewModelHostThumbnailContainer{aspect-ratio:9/16;border-radius:8px;overflow:hidden;background:#e5e5e5}
badge-shape{position:absolute;right:8px;bottom:8px;background:rgba(0,0,0,.6);color:#fff;font-size:1.2rem;padding:1px 4px;border-radius:4px}
yt-thumbnail-overlay-progress-bar-view-model{position:absolute;left:0;right:0;bottom:0;height:4px;background:rgba(255,255,255,.6)}
.ytThumbnailOverlayProgressBarHostWatchedProgressBar,.ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment{height:100%;background:#f03}
yt-lockup-metadata-view-model{display:flex;gap:12px;margin-top:12px}
.yt-lockup-metadata-view-model__avatar img{width:36px;height:36px;border-radius:50%;display:block;background:#ddd}
.yt-lockup-metadata-view-model__text-container{flex:1;min-width:0}
.yt-lockup-metadata-view-model__heading-reset{margin:0;font-size:inherit}
.yt-lockup-metadata-view-model__title{font-size:1.6rem;font-weight:500;line-height:2.2rem;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:inherit;text-decoration:none}
.yt-content-metadata-view-model__metadata-row{font-size:1.4rem;line-height:2rem;color:#606060}
.yt-content-metadata-view-model__metadata-row a{color:inherit;text-decoration:none}
button{font:inherit;background:none;border:0;padding:0;color:inherit}
.yt-spec-button-shape-next{display:inline-flex;align-items:center;height:36px;padding:0 16px;border-radius:18px;background:rgba(0,0,0,.05)}
.yt-spec-button-shape-next--icon-button{width:36px;padding:0;justify-content:center;background:none}
.yt-spec-touch-feedback-shape{position:absolute;inset:0;pointer-events:none}
ytd-feed-filter-chip-bar-renderer #chips{display:flex;gap:12px;padding:12px 24px}
yt-chip-cloud-chip-renderer{display:inline-block;padding:6px 12px;border-radius:8px;background:rgba(0,0,0,.05)}
ytd-watch-flexy #columns{display:flex;max-width:1754px;margin:0 auto}
ytd-watch-flexy #primary{flex:1;min-width:0;padding:24px 24px 0}
ytd-watch-flexy #secondary{width:402px;flex:none;padding:24px 24px 0 0}
#movie_player{position:relative;aspect-ratio:16/9;background:#000;overflow:hidden}
#movie_player video{position:absolute;width:100%;height:100%}
.ytp-chrome-bottom{position:absolute;left:12px;right:12px;bottom:0;height:48px;display:flex;align-items:center}
.ytp-chrome-controls{display:flex;justify-content:space-between;width:100%}
.ytp-button{width:48px;height:48px}
#below{padding-top:12px}
ytd-watch-metadata h1{font-size:2rem;line-height:2.8rem;margin:0}
#top-row,#owner{display:flex;align-items:center;gap:12px;justify-content:space-between}
ytd-comment-thread-renderer{display:flex;gap:16px;margin-bottom:16px}
ytd-comment-thread-renderer img{width:40px;height:40px;border-radius:50%}
ytd-playlist-panel-renderer #items{max-height:480px;overflow-y:auto}
ytd-playlist-panel-video-renderer #container{display:flex;gap:8px;padding:4px 8px}
ytd-thumbnail{display:block;position:relative;width:100px;aspect-ratio:16/9;border-radius:8px;overflow:hidden;background:#e5e5e5}
ytd-thumbnail-overlay-time-status-renderer{position:absolute;right:4px;bottom:4px;font-size:1.2rem;background:rgba(0,0,0,.6);color:#fff}
ytd-thumbnail-overlay-resume-playback-renderer{position:absolute;left:0;right:0;bottom:0;height:4px}
ytd-thumbnail-overlay-resume-playback-renderer #progress{height:100%;background:#f03}
ytd-playlist-video-list-renderer #contents > yt-lockup-view-model{margin:0 0 8px}
yt-page-header-view-model{display:block;padding:24px;border-radius:16px;background:#f2f2f2;margin:24px}
.page-header-view-model-wiz__page-header-title h1{font-size:3.6rem;margin:0}
yt-flexible-actions-view-model{display:flex;gap:8px;margin-top:16px}
`;

const COURSE_LEN = 500;
const COURSE = playlistId(1);
const COURSE_CHANNEL = 5;
const STORED_WATCHED = 30;
const NOW_WATCHED = 40;
function courseVideos() {
  const r = seededRandom(77);
  return Array.from({ length: COURSE_LEN }, (_, i) => makeVideo(r, 1, i, COURSE_CHANNEL));
}

const TOPIC_NAMES = ["Linear Algebra", "Compilers", "Thermodynamics", "Machine Learning", "European History", "Music Theory", "Databases", "Statistics"];
const PLAYLIST_SIZES = [
  [COURSE_LEN], [24, 61], [38, 12, 90], [120, 45], [33], [18, 27, 52, 15], [75, 40], [150, 22],
];
function libraryPlaylists() {
  let n = 2;
  return PLAYLIST_SIZES.map((sizes, t) =>
    sizes.map((size, j) => {
      if (t === 0 && j === 0) return { id: COURSE, size, ns: 1 };
      const id = playlistId(n);
      return { id, size, ns: 100 + n++ };
    })
  );
}

export function storageSeed(scenario) {
  const plists = libraryPlaylists();
  const topics = plists.map((pls, t) => ({
    id: `t_bench_${t}`,
    name: TOPIC_NAMES[t],
    playlists: pls.map((p) => ({ id: p.id })),
    videos: [],
  }));
  const progress = {};
  const course = courseVideos();
  plists.flat().forEach((p, k) => {
    const r = seededRandom(500 + k);
    const vids =
      p.id === COURSE
        ? course.slice(0, 100)
        : Array.from({ length: p.size }, (_, i) => makeVideo(r, p.ns, i, (k * 3) % SUBSCRIBED));
    const watchedUpTo = p.id === COURSE ? STORED_WATCHED : Math.floor(p.size * r());
    progress[p.id] = {
      updatedAt: 1760000000000 + k,
      title: p.id === COURSE ? "Linear Algebra — the full course" : `${TOPIC_NAMES[k % 8]} part ${k}`,
      videos: vids.map((v, i) => ({
        id: v.id,
        title: v.title,
        duration: v.duration,
        watched: i < watchedUpTo,
        ratio: i < watchedUpTo ? 1 : i === watchedUpTo ? 0.4 : 0,
        order: i + 1,
      })),
    };
  });
  const stars = {};
  for (const [c, rating] of STARRED) stars[CHANNELS[c].handle] = rating;
  const blocked = {};
  BLOCKED_CHANNELS.forEach((c, i) => (blocked[CHANNELS[c].handle] = 1760000000000 + i + " " + CHANNELS[c].id));
  const read = {};
  const archived = {};
  const feed = subsFeed(800);
  feed.forEach((v, i) => {
    if (i % 5 < 2) read[v.id] = 1760000000000 + i;
    if (i % 23 === 7) archived[v.id] = 1760000000000 + i;
  });
  for (let i = 0; i < 2000; i++) read[videoId(7000, i)] = 1750000000000 + i;
  for (let i = 0; i < 20; i++) archived[videoId(7100, i)] = 1750000000000 + i;
  return {
    sync: {
      settings: Object.assign({ masterEnabled: true, peekView: "grid" }, scenario.settings || {}),
      topics,
      stars,
      blocked,
    },
    local: { progress, read, archived },
  };
}

function subsFeed(n) {
  const r = seededRandom(11);
  return Array.from({ length: n }, (_, i) => makeVideo(r, 2, i, Math.floor(r() * SUBSCRIBED)));
}
function subsRow(v, i) {
  if (i % 50 === 25) return adItem(i) + richItem(lockup(v, { href: `/watch?v=${v.id}` }));
  return richItem(lockup(v, { href: `/watch?v=${v.id}`, channelLink: i % 30 !== 13, progress: i % 9 === 4 ? 0.6 : 0 }));
}

function homeFeed(n, from = 0) {
  const r = seededRandom(21 + from);
  return Array.from({ length: n }, (_, i) => {
    const k = from + i;
    const channel = k % 10 === 3 ? BLOCKED_CHANNELS[k % BLOCKED_CHANNELS.length] : Math.floor(r() * 80);
    return makeVideo(r, 3, k, channel);
  });
}

function chips() {
  const labels = ["All", "Music", "Mixes", "Lectures", "Mathematics", "Podcasts", "Live", "Computer science", "History", "Recently uploaded", "Watched", "New to you"];
  return `<ytd-feed-filter-chip-bar-renderer class="style-scope ytd-rich-grid-renderer"><div id="chips-wrapper" class="style-scope ytd-feed-filter-chip-bar-renderer"><div id="chips" class="style-scope ytd-feed-filter-chip-bar-renderer">${labels.map((l) => `<yt-chip-cloud-chip-renderer class="style-scope ytd-feed-filter-chip-bar-renderer" role="tab"><chip-shape class="ytChipShapeHost"><button class="ytChipShapeButtonReset" role="tab"><div class="ytChipShapeChip">${l}</div></button></chip-shape></yt-chip-cloud-chip-renderer>`).join("")}</div></div></ytd-feed-filter-chip-bar-renderer>`;
}

function browse(subtype, body, extra = "") {
  return `<ytd-browse class="style-scope ytd-page-manager" role="main" page-subtype="${subtype}">${extra}<ytd-two-column-browse-results-renderer class="style-scope ytd-browse grid grid-disabled" page-subtype="${subtype}"><div id="primary" class="style-scope ytd-two-column-browse-results-renderer">${body}</div><div id="secondary" class="style-scope ytd-two-column-browse-results-renderer"></div></ytd-two-column-browse-results-renderer></ytd-browse>`;
}
const richGrid = (header, rows) =>
  `<ytd-rich-grid-renderer class="style-scope ytd-two-column-browse-results-renderer"><div id="header" class="style-scope ytd-rich-grid-renderer">${header}</div><div id="contents" class="style-scope ytd-rich-grid-renderer">${rows}${continuation()}</div></ytd-rich-grid-renderer>`;

function panelRow(v, i, selected) {
  const href = `/watch?v=${v.id}&list=${COURSE}&index=${i + 1}`;
  const prog = i < NOW_WATCHED ? `<ytd-thumbnail-overlay-resume-playback-renderer class="style-scope ytd-thumbnail"><div id="progress" class="style-scope ytd-thumbnail-overlay-resume-playback-renderer" style="width: 100%;"></div></ytd-thumbnail-overlay-resume-playback-renderer>` : "";
  return (
    `<ytd-playlist-panel-video-renderer id="playlist-items" class="style-scope ytd-playlist-panel-renderer" lockup="true"${selected ? " selected" : ""}><a id="wc-endpoint" class="yt-simple-endpoint style-scope ytd-playlist-panel-video-renderer" href="${href}"><div id="container" class="style-scope ytd-playlist-panel-video-renderer"><div id="index-container"><span id="index" class="style-scope ytd-playlist-panel-video-renderer">${selected ? "▶" : i + 1}</span></div>` +
    `<div id="thumbnail-container"><ytd-thumbnail class="style-scope ytd-playlist-panel-video-renderer"><a id="thumbnail" class="yt-simple-endpoint inline-block style-scope ytd-thumbnail" href="${href}"><yt-image class="style-scope ytd-thumbnail"><img class="yt-core-image" alt=""></yt-image><div id="overlays" class="style-scope ytd-thumbnail"><ytd-thumbnail-overlay-time-status-renderer class="style-scope ytd-thumbnail" overlay-style="DEFAULT"><badge-shape class="badge-shape-wiz badge-shape-wiz--thumbnail-default"><div class="badge-shape-wiz__text">${v.duration}</div></badge-shape><span id="text" class="style-scope ytd-thumbnail-overlay-time-status-renderer">${v.duration}</span></ytd-thumbnail-overlay-time-status-renderer>${prog}</div></a></ytd-thumbnail></div>` +
    `<div id="meta" class="style-scope ytd-playlist-panel-video-renderer"><h4 class="style-scope ytd-playlist-panel-video-renderer"><span id="video-title" class="style-scope ytd-playlist-panel-video-renderer" title="${esc(v.title)}">${esc(v.title)}</span></h4><div id="byline-container"><span id="byline" class="style-scope ytd-playlist-panel-video-renderer">${esc(v.channel.name)}</span></div></div></div></a>` +
    `<div id="menu" class="style-scope ytd-playlist-panel-video-renderer"><ytd-menu-renderer class="style-scope ytd-playlist-panel-video-renderer"><yt-icon-button id="button"><button aria-label="Action menu">${icon(KEBAB_PATH)}</button></yt-icon-button></ytd-menu-renderer></div></ytd-playlist-panel-video-renderer>`
  );
}

function commentThread(r, i) {
  const c = CHANNELS[Math.floor(r() * 80)];
  return `<ytd-comment-thread-renderer class="style-scope ytd-item-section-renderer"><ytd-comment-view-model id="comment" class="style-scope ytd-comment-thread-renderer"><div id="author-thumbnail"><a href="/${esc(c.handle)}"><yt-img-shadow><img alt=""></yt-img-shadow></a></div><div id="main"><div id="header"><a id="author-text" href="/${esc(c.handle)}"><span>${esc(c.handle)}</span></a><span id="published-time-text"><a href="/watch?v=x&lc=${i}">${1 + i} days ago</a></span></div><div id="content"><yt-attributed-string id="content-text"><span class="yt-core-attributed-string" role="text">This finally made ${TOPIC_WORDS[i % TOPIC_WORDS.length]} click for me. The part around ${i + 2}:${String(i * 7 % 60).padStart(2, "0")} is brilliant.</span></yt-attributed-string></div><ytd-comment-engagement-bar id="action-buttons"><div id="toolbar">${button("Like")}${button("Reply")}</div></ytd-comment-engagement-bar></div></ytd-comment-view-model></ytd-comment-thread-renderer>`;
}

const sidebarRow = (v) => lockup(v, { href: `/watch?v=${v.id}`, horizontal: true, avatar: false });

function watchPage(sc) {
  const course = courseVideos();
  const cur = NOW_WATCHED;
  const v = course[cur];
  const r = seededRandom(31);
  const related = homeFeed(sc.relatedRows, 5000);
  const panel = course.slice(0, 100).map((x, i) => panelRow(x, i, i === cur)).join("");
  const desc = Array.from({ length: 12 }, (_, i) => `<span class="yt-core-attributed-string--link-inherit-color">${esc(TITLE_FORMS[i % TITLE_FORMS.length](TOPIC_WORDS[i % TOPIC_WORDS.length], i))}. </span>`).join("");
  const page =
    `<ytd-watch-flexy class="style-scope ytd-page-manager hide-skeleton" role="main" video-id="${v.id}" flexy is-two-columns_ playlist>` +
    `<div id="full-bleed-container" class="style-scope ytd-watch-flexy"></div><div id="columns" class="style-scope ytd-watch-flexy">` +
    `<div id="primary" class="style-scope ytd-watch-flexy"><div id="primary-inner" class="style-scope ytd-watch-flexy"><div id="player" class="style-scope ytd-watch-flexy"><div id="player-container-outer"><div id="player-container-inner"><div id="player-container" class="style-scope ytd-watch-flexy" role="complementary"><ytd-player id="ytd-player" class="style-scope ytd-watch-flexy"><div id="container" class="style-scope ytd-player">` +
    `<div id="movie_player" class="html5-video-player ytp-transparent ytp-exp-bottom-control-flexbox ytp-modern-caption ytp-hide-info-bar ytp-large-width-mode ytp-autohide paused-mode" tabindex="-1" aria-label="YouTube Video Player"><div class="html5-video-container"><video class="video-stream html5-main-video" tabindex="-1" playsinline></video></div>` +
    `<div class="ytp-gradient-top"></div><div class="ytp-chrome-top"><div class="ytp-title"><a class="ytp-title-link" href="/watch?v=${v.id}">${esc(v.title)}</a></div></div>` +
    `<div class="ytp-ce-element ytp-ce-video"></div><div class="ytp-ce-element ytp-ce-channel"></div><div class="ytp-cards-teaser"></div>` +
    `<div class="html5-endscreen ytp-player-content videowall-endscreen" style="display:none"><div class="ytp-endscreen-content"></div><button class="ytp-endscreen-previous"></button><button class="ytp-endscreen-next"></button></div>` +
    `<div class="ytp-autonav-endscreen-countdown-overlay" style="display:none"><div class="ytp-autonav-endscreen-upnext-container"><button class="ytp-autonav-endscreen-upnext-cancel-button">Cancel</button></div></div>` +
    `<div class="ytp-gradient-bottom"></div><div class="ytp-chrome-bottom"><div class="ytp-progress-bar-container"><div class="ytp-progress-bar" role="slider"></div></div><div class="ytp-chrome-controls"><div class="ytp-left-controls"><button class="ytp-play-button ytp-button" aria-label="Play (k)"></button><button class="ytp-next-button ytp-button"></button><div class="ytp-time-display"><span class="ytp-time-current">0:00</span> / <span class="ytp-time-duration">${v.duration}</span></div></div><div class="ytp-right-controls"><button class="ytp-button ytp-autonav-toggle-button" aria-checked="true"></button><button class="ytp-subtitles-button ytp-button"></button><button class="ytp-settings-button ytp-button"></button><button class="ytp-size-button ytp-button"></button><button class="ytp-fullscreen-button ytp-button"></button></div></div></div></div>` +
    `</div></ytd-player></div></div></div></div>` +
    `<div id="below" class="style-scope ytd-watch-flexy"><ytd-watch-metadata class="watch-active-metadata style-scope ytd-watch-flexy" video-id="${v.id}"><div id="title" class="style-scope ytd-watch-metadata"><h1 class="style-scope ytd-watch-metadata"><yt-formatted-string class="style-scope ytd-watch-metadata">${esc(v.title)}</yt-formatted-string></h1></div>` +
    `<div id="top-row" class="style-scope ytd-watch-metadata"><div id="owner" class="style-scope ytd-watch-metadata"><ytd-video-owner-renderer class="style-scope ytd-watch-metadata"><a href="/${esc(v.channel.handle)}"><yt-img-shadow><img alt="" width="40"></yt-img-shadow></a><div id="upload-info"><ytd-channel-name id="channel-name"><div id="container"><div id="text-container"><yt-formatted-string id="text"><a href="/${esc(v.channel.handle)}">${esc(v.channel.name)}</a></yt-formatted-string></div></div></ytd-channel-name><yt-formatted-string id="owner-sub-count">1.2M subscribers</yt-formatted-string></div></ytd-video-owner-renderer><div id="subscribe-button"><ytd-subscribe-button-renderer>${button("Subscribe")}</ytd-subscribe-button-renderer></div></div>` +
    `<div id="actions" class="style-scope ytd-watch-metadata"><ytd-menu-renderer class="style-scope ytd-watch-metadata"><div id="top-level-buttons-computed">${button("Like")}${button("Share")}${button("Save")}</div><yt-icon-button id="button"><button aria-label="More actions">${icon(KEBAB_PATH)}</button></yt-icon-button></ytd-menu-renderer></div></div>` +
    `<div id="bottom-row" class="style-scope ytd-watch-metadata"><div id="description" class="style-scope ytd-watch-metadata"><ytd-text-inline-expander id="description-inline-expander"><yt-attributed-string><span class="yt-core-attributed-string" role="text">${desc}</span></yt-attributed-string></ytd-text-inline-expander></div></div></ytd-watch-metadata>` +
    `<div id="comments-wrap"><ytd-comments id="comments" class="style-scope ytd-watch-flexy"><ytd-item-section-renderer id="sections" class="style-scope ytd-comments"><div id="contents" class="style-scope ytd-item-section-renderer">${Array.from({ length: 20 }, (_, i) => commentThread(r, i)).join("")}${continuation()}</div></ytd-item-section-renderer></ytd-comments></div></div></div></div>` +
    `<div id="secondary" class="style-scope ytd-watch-flexy"><div id="secondary-inner" class="style-scope ytd-watch-flexy"><div id="panels" class="style-scope ytd-watch-flexy">` +
    ["engagement-panel-structured-description", "engagement-panel-comments-section", "engagement-panel-macro-markers-description-chapters", "engagement-panel-searchable-transcript", "engagement-panel-ads"]
      .map((t) => `<ytd-engagement-panel-section-list-renderer class="style-scope ytd-watch-flexy" target-id="${t}" visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN"><div id="header"></div><div id="content"></div></ytd-engagement-panel-section-list-renderer>`)
      .join("") +
    `</div><div id="chat-container" class="style-scope ytd-watch-flexy"></div>` +
    `<div id="playlist" class="style-scope ytd-watch-flexy"><ytd-playlist-panel-renderer id="playlist" class="style-scope ytd-watch-flexy" js-panel-height><div id="container" class="style-scope ytd-playlist-panel-renderer"><div id="header-contents" class="style-scope ytd-playlist-panel-renderer"><div id="header-description" class="style-scope ytd-playlist-panel-renderer"><h3 class="style-scope ytd-playlist-panel-renderer"><yt-formatted-string id="title" class="title style-scope ytd-playlist-panel-renderer"><a class="yt-simple-endpoint style-scope yt-formatted-string" href="/playlist?list=${COURSE}">Linear Algebra — the full course</a></yt-formatted-string></h3><div id="publisher-container"><yt-formatted-string id="publisher-text">${esc(v.channel.name)}</yt-formatted-string> - <span id="index-message">${cur + 1} / ${COURSE_LEN}</span></div></div></div><div id="items" class="playlist-items style-scope ytd-playlist-panel-renderer">${panel}</div></div></ytd-playlist-panel-renderer></div>` +
    `<div id="related" class="style-scope ytd-watch-flexy"><ytd-watch-next-secondary-results-renderer class="style-scope ytd-watch-flexy"><div id="items" class="style-scope ytd-watch-next-secondary-results-renderer">${related.map(sidebarRow).join("")}${continuation()}</div></ytd-watch-next-secondary-results-renderer></div>` +
    `</div></div></div></ytd-watch-flexy>`;
  return shell({ title: `${v.title} - YouTube`, page, guide: false });
}

function playlistRow(v, i) {
  const href = `/watch?v=${v.id}&list=${COURSE}&index=${i + 1}&pp=iAQB`;
  const progress = i < NOW_WATCHED ? 1 : i === NOW_WATCHED ? 0.35 : 0;
  return lockup(v, { href, horizontal: true, progress, avatar: false });
}

function playlistPage(sc) {
  const course = courseVideos();
  const header =
    `<div id="page-header" class="style-scope ytd-browse"><yt-page-header-renderer class="style-scope ytd-browse"><yt-page-header-view-model class="page-header-view-model-wiz page-header-view-model-wiz--has-banner ytPageHeaderViewModelHost"><div class="page-header-view-model-wiz__page-header-content"><div class="page-header-view-model-wiz__page-header-headline"><div class="page-header-view-model-wiz__page-header-headline-info">` +
    `<yt-dynamic-text-view-model class="page-header-view-model-wiz__page-header-title page-header-view-model-wiz__page-header-title--page-header-title-large"><h1 class="dynamic-text-view-model-wiz__h1"><span class="yt-core-attributed-string" role="text">Linear Algebra — the full course</span></h1></yt-dynamic-text-view-model>` +
    `<yt-content-metadata-view-model class="page-header-view-model-wiz__page-header-content-metadata yt-content-metadata-view-model-wiz"><div class="yt-content-metadata-view-model-wiz__metadata-row"><span class="yt-core-attributed-string">by <a href="/${esc(CHANNELS[COURSE_CHANNEL].handle)}">${esc(CHANNELS[COURSE_CHANNEL].name)}</a></span></div><div class="yt-content-metadata-view-model-wiz__metadata-row"><span>Playlist</span><span> • </span><span>${COURSE_LEN} videos</span><span> • </span><span>2,345,678 views</span></div></yt-content-metadata-view-model>` +
    `<yt-description-preview-view-model class="page-header-view-model-wiz__page-header-description"><span class="yt-core-attributed-string">Every lecture of the course, in order, with problem sets.</span></yt-description-preview-view-model>` +
    `<yt-flexible-actions-view-model class="yt-flexible-actions-view-model-wiz yt-flexible-actions-view-model-wiz--inline"><div class="yt-flexible-actions-view-model-wiz__action-row"><div class="yt-flexible-actions-view-model-wiz__action">${button("Play all")}</div><div class="yt-flexible-actions-view-model-wiz__action">${button("Shuffle")}</div><div class="yt-flexible-actions-view-model-wiz__action">${kebab()}</div></div></yt-flexible-actions-view-model>` +
    `</div></div></div></yt-page-header-view-model></yt-page-header-renderer></div>`;
  const twin =
    `<ytd-playlist-sidebar-renderer class="style-scope ytd-browse" hidden><div id="items"><ytd-playlist-sidebar-primary-info-renderer class="style-scope ytd-playlist-sidebar-renderer"><div id="title-form"><div id="title"><yt-formatted-string>Linear Algebra — the full course</yt-formatted-string></div></div><div id="stats"><yt-formatted-string class="style-scope ytd-playlist-sidebar-primary-info-renderer"><span>${COURSE_LEN}</span><span> videos</span></yt-formatted-string><yt-formatted-string>2,345,678 views</yt-formatted-string></div><div id="play-buttons"></div></ytd-playlist-sidebar-primary-info-renderer></div></ytd-playlist-sidebar-renderer>`;
  const rows = course.slice(0, sc.rows).map(playlistRow).join("");
  const body =
    `<ytd-section-list-renderer class="style-scope ytd-two-column-browse-results-renderer"><div id="contents" class="style-scope ytd-section-list-renderer"><ytd-item-section-renderer class="style-scope ytd-section-list-renderer"><div id="contents" class="style-scope ytd-item-section-renderer"><ytd-playlist-video-list-renderer class="style-scope ytd-item-section-renderer"><div id="contents" class="style-scope ytd-playlist-video-list-renderer">${rows}${continuation()}</div></ytd-playlist-video-list-renderer></div></ytd-item-section-renderer></div></ytd-section-list-renderer>`;
  return shell({ title: "Linear Algebra — the full course - YouTube", page: browse("playlist", body, header + twin) });
}

export const SCENARIOS = {
  subscriptions: {
    path: "/feed/subscriptions",
    about: "Subscriptions inbox: 300 rows (lockups, a Shorts shelf, collab and ad rows); +50 rows per batch",
    expect: ["#ytr-subs-header", 'ytd-browse[page-subtype="subscriptions"] [data-ytr-mailrow]'],
    rows: 300,
    batchSize: 50,
    batches: 4,
    page(sc) {
      const feed = subsFeed(sc.rows);
      const rows = feed.slice(0, 12).map(subsRow).join("") + shortsShelf(seededRandom(12), 4) + feed.slice(12).map((v, i) => subsRow(v, i + 12)).join("");
      return shell({ title: "Subscriptions - YouTube", page: browse("subscriptions", richGrid(`<div id="title-container"><h2>Latest</h2></div>`, rows)) });
    },
    batch(sc, k) {
      const feed = subsFeed(sc.rows + sc.batches * sc.batchSize);
      const from = sc.rows + k * sc.batchSize;
      return { container: 'ytd-browse[page-subtype="subscriptions"] ytd-rich-grid-renderer > #contents', html: feed.slice(from, from + sc.batchSize).map((v, i) => subsRow(v, from + i)).join("") };
    },
  },
  home: {
    path: "/",
    about: "Home: the Library over a 48-row feed (hidden), chips, Shorts shelf; 8 topics, 18 playlists; +24 rows per batch into the hidden feed",
    expect: ["#yt-rework-learning"],
    rows: 48,
    batchSize: 24,
    batches: 4,
    page(sc) {
      const feed = homeFeed(sc.rows);
      const rows = feed.slice(0, 8).map((v) => richItem(lockup(v, { href: `/watch?v=${v.id}` }))).join("") + shortsShelf(seededRandom(22), 5) + feed.slice(8).map((v) => richItem(lockup(v, { href: `/watch?v=${v.id}` }))).join("");
      return shell({ title: "YouTube", page: browse("home", richGrid(chips(), rows)) });
    },
    batch(sc, k) {
      const feed = homeFeed(sc.batchSize, sc.rows + k * sc.batchSize);
      return { container: 'ytd-browse[page-subtype="home"] ytd-rich-grid-renderer > #contents', html: feed.map((v) => richItem(lockup(v, { href: `/watch?v=${v.id}` }))).join("") };
    },
  },
  watch: {
    path: `/watch?v=${courseVideos()[NOW_WATCHED].id}&list=${COURSE}&index=${NOW_WATCHED + 1}`,
    about: "Watch: lecture 41 of a tracked 500-video course — player, 100-row playlist panel, 20 comments, 20 related; +20 related per batch (LearnTube hides them)",
    expect: ["#yt-rework-focus-strip"],
    rows: 20,
    relatedRows: 20,
    batchSize: 20,
    batches: 4,
    page: watchPage,
    batch(sc, k) {
      const rows = homeFeed(sc.batchSize, 6000 + k * sc.batchSize);
      return { container: "ytd-watch-next-secondary-results-renderer > #items", html: rows.map(sidebarRow).join("") };
    },
  },
  playlist: {
    path: `/playlist?list=${COURSE}`,
    about: "Playlist: a tracked 500-video course, first 100 rows rendered; +100 rows per batch (YouTube's page size)",
    expect: ["#ytr-pl-add"],
    rows: 100,
    batchSize: 100,
    batches: 4,
    page: playlistPage,
    batch(sc, k) {
      const course = courseVideos();
      const from = sc.rows + k * sc.batchSize;
      return { container: "ytd-playlist-video-list-renderer > #contents", html: course.slice(from, from + sc.batchSize).map((v, i) => playlistRow(v, from + i)).join("") };
    },
  },
  "home-feed": {
    path: "/",
    about: "Home with 'Replace Home' off: the native 48-row feed, block stamps on every row; +24 rows per batch",
    expect: ['ytd-browse[page-subtype="home"] ytd-rich-item-renderer[data-ytr-chan]'],
    rows: 48,
    batchSize: 24,
    batches: 4,
    settings: { toggles: { replaceHome: false } },
    optional: true,
    page(sc) {
      return SCENARIOS.home.page(sc);
    },
    batch(sc, k) {
      return SCENARIOS.home.batch(sc, k);
    },
  },
};

export const DEFAULT_SCENARIOS = Object.keys(SCENARIOS).filter((k) => !SCENARIOS[k].optional);
