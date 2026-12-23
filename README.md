# LearnTube

**Turn YouTube into a calm place to learn.** LearnTube is a tiny, open-source
Manifest V3 extension for Chromium browsers that strips the distractions out of
YouTube and reshapes it into a focused study tool — from one master on/off
switch, with a per-surface switch for any piece you want handed back.

> No build step, no dependencies, no tracking. The source files in this
> repository *are* the shipped extension.

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/jejlhdamaodimmhcomnihmepididhbde?label=Chrome%20Web%20Store&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/jejlhdamaodimmhcomnihmepididhbde)

**[➜ Install LearnTube from the Chrome Web Store](https://chromewebstore.google.com/detail/jejlhdamaodimmhcomnihmepididhbde)**

## What it does

- **Master switch and nine switches.** The toolbar icon opens the popup, and
  its first switch turns the whole rework on or off; off is plain YouTube. The
  popup has a switch per piece, so you can hand back any one of them.
- **Shorts, gone.** Shelves, tiles, the sidebar entry and a channel's Shorts
  tab are hidden, in any language. A link to a Short opens the normal player.
  A page with nothing but Shorts on it says so in one line instead of going
  blank, and stops loading more.
- **Subscriptions as an inbox.** A compact two-line list. Opened videos dim,
  you can star creators, filter to your VIPs and save a video to a topic. A
  saved video shows a small dot on its **···** button and is listed in that
  topic, where you can tick it done or remove it. **Archive** hides a video
  from the inbox for good, with an **Undo** for a few seconds; the list of
  archived videos is kept on this device only.
- **A Learning home.** Your own library of YouTube playlists ("topics"), with
  progress per course, a "Continue where you left off" row and a lecture
  checklist, in place of the recommendation-stuffed home page.
- **Show feed (Peek).** One button reveals what the algorithm would have shown,
  on request, as a List or a Grid. Peeking never feeds the algorithm.
- **Block a channel.** Pick it from a video's own **⋮** menu and that creator's
  videos leave everywhere recommendations render, hashtag pages and sidebar
  rows with no channel link included. Blocks sync across your devices and are
  undone from the popup.
- **A calmer watch page.** Suggestions, comments and end screens are removed,
  the top bar is reduced to a LearnTube wordmark, the menu button, search
  (voice search included) and account, and chapters, transcript and
  description still open on request.
- **Speed control.** A **− speed +** pill (0.25× to 4×) plus two keys, **[**
  and **]** by default, that you can rebind in the popup. One switch turns it
  all off, and it never speeds up an ad.
- **Search left alone, failures reported.** The results page is untouched
  (apart from the Shorts switch, and its line when only Shorts are left). If
  Chrome refuses to save a change, a calm line tells you what wasn't saved.

Every detail is in [docs/FEATURES.md](docs/FEATURES.md). It is all
display-only: LearnTube **never reorders your feed or touches YouTube's
recommendation algorithm.**

## Install

**[Install from the Chrome Web Store →](https://chromewebstore.google.com/detail/jejlhdamaodimmhcomnihmepididhbde)**
and click **Add to Chrome**. LearnTube needs Chrome 111 or newer (or a Chromium
browser built on 111+).

To run it from source, load it unpacked:

1. **Download this repository** (clone it, or unzip the ZIP somewhere
   permanent; the browser loads the extension from that folder).
2. Open your browser's extensions page: `chrome://extensions` (Chrome),
   `edge://extensions` (Edge) or `brave://extensions` (Brave).
3. Turn on **Developer mode** (top-right on Chrome/Brave, left sidebar on Edge).
4. Click **Load unpacked** and select the folder containing `manifest.json`.
5. Open <https://www.youtube.com/feed/subscriptions> and you're set.

Click the toolbar icon any time to open the popup; the master switch is its
first control.

## Privacy

- **No data is collected, sold, or shared.** No servers, analytics or accounts.
- **All state lives on your device**, in the browser's own storage. Settings
  (switches, topics with the ids of videos saved to them, stars, blocked
  channels) sync via your own browser account if sync is on; watched progress,
  lecture ticks, read/archived state and saved videos' titles, creator names and
  done ticks stay local. **Nothing is ever sent off-device by the extension.**
- **No remote code.** Only the JavaScript and CSS in this folder runs. The one
  network call it makes is a same-origin fetch of the page of a playlist you
  added as a topic, to read its public title and lecture data.

Full policy: [PRIVACY.md](PRIVACY.md).

## How it works

- `content.js` runs at `document_start` and toggles one CSS class on `<html>`,
  which survives YouTube's single-page navigation without polling. It also does
  the jobs CSS can't: the `/shorts/*` redirect, the line on a page left with
  only Shorts, the Learning home, the Subscriptions inbox controls and reading
  your watched progress.
- `spa-nav.js` runs in the page's own context, the only place YouTube's router
  can be reached, and hands LearnTube's links to it. When LearnTube asks, it
  also reads which channel a video row belongs to (its id and @handle) from
  YouTube's own data for that row, because most watch-page sidebar rows have no
  channel link, and to learn the other name of a channel blocked under one name
  only. It stores and sends nothing. (On **‹ Back to <topic>** it
  briefly sets one YouTube in-page flag,
  `web_watch_disable_playlist_auto_miniplayer`; see PRIVACY.md.)
- `subscriptions-list.css` does the visual work, with page-scoped and
  site-wide rules. Master off removes the class, so plain YouTube returns.

## Permissions

- `storage`: to save your settings and progress on your device.
- Access to `https://www.youtube.com/*`: so the content script can restyle
  YouTube. It runs on YouTube and nowhere else.

## If it ever breaks

YouTube periodically renames its internal page elements, the most likely cause
of a silent break (e.g. Subscriptions reverting to its default layout). Open the
affected page, right-click the element → **Inspect**, and check whether the
tag/id names still match those in `subscriptions-list.css`. Update what
changed, click **reload** (↻) on the extension, and hard-reload every open
YouTube tab (open tabs keep the old copy; LearnTube will say so). Issues and
pull requests are welcome.

## Contributing

Changes reach `main` through a pull request, and CI has to pass first. To run
the same checks locally (Node 22 or newer):

```sh
npm ci
npx playwright install chromium
npm test
```

That lints the scripts and the stylesheet, checks the manifest and permissions
against [PRIVACY.md](PRIVACY.md), builds the package, and loads it into a real
Chromium against a stub page (never the real YouTube). The dev tools are for
checking only: the extension still has no build step and no dependencies.
Comments are not allowed in the code, and lint fails on any it finds (the
static check covers `popup.html`).
[UPDATE.md](UPDATE.md) has the full release loop, and
[docs/BENCHMARKS.md](docs/BENCHMARKS.md) shows what each version costs the
browser (`npm run score` measures it again).

## License

[MIT](LICENSE) © 2026 Jenish Shobhit
