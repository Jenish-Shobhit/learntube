# Updating LearnTube

The repeatable loop for shipping a new version to the Chrome Web Store: change, bump, merge, test the zip,
approve, store.

## 1. Make the change
Edit the runtime files (`content.js`, `spa-nav.js`, `subscriptions-list.css`, `popup.*`, `manifest.json`).
Test locally: `chrome://extensions` → click **reload (↻)** on the unpacked extension → **hard-reload
every open YouTube tab**. A tab that was already open keeps the old copy (MV3 doesn't re-inject into
it); the first time you navigate or use a LearnTube control there it shows "LearnTube was updated or
turned off — reload this tab." with a **Reload** button — that line is your cue, not a bug.

Then run the checks CI runs (Node 22 or newer; `npm ci` and the Chromium download are one-time):

```sh
npm ci
npx playwright install chromium
npm test    # lint, manifest/permission/package checks, release script tests, then a smoke test in a real Chromium
```

`npm test` never opens the real YouTube (the smoke test answers every request with an empty stub
page), so it does not replace the walk-through in step 4.

CI builds the zip once and runs that smoke test on that exact file; both the zip and its sha256 are on the
run's page under **Artifacts** for 35 days. Building the same code again gives a different sha256, so use
that file rather than a new one. To test a zip yourself: `npm run smoke -- --zip dist/learntube-<version>.zip`.

Comments are not allowed in the code. `npm run lint` fails on any comment in a `.js`, `.mjs` or
`.css` file (a shebang on line 1 is fine), and `npm run check` fails on an HTML comment in
`popup.html` or a CSS comment in its `<style>` block. An `eslint-disable` or `stylelint-disable`
comment does not switch this off; it is a comment too. Use clear names, and put any explanation in
the docs.

Some helpers and constants (the layout of synced storage and the speed-key rules) are duplicated in
`popup.js` and `content.js` on purpose, because the extension has no bundler and the two files cannot
import from each other. The two copies must stay
identical (compared token by token, so whitespace and quote style do not matter), or the popup and the
pages will disagree about how synced data is stored. `npm run check` fails when a listed copy differs,
is missing, or when a new helper is duplicated without being listed. The lists live in
`scripts/lib/duplicated-helpers.mjs`: `SHARED_HELPERS` for copies that must match, and
`ALLOWED_TO_DIFFER` for same-named declarations that are meant to differ.

**Performance (optional, not part of `npm test` or CI).** For a change meant to make LearnTube faster,
or one that might make it slower, measure it:

```sh
npm run score                     # old releases and your copy, one table (--write puts it in docs/BENCHMARKS.md)
npm run score -- --only load --pages home --top 20   # one page, with the busiest functions
npm run bench                     # the working tree, next to the same pages with no extension
npm run bench -- --compare main   # main (baseline) vs your working tree, A/B interleaved
npm run bench -- --help           # runs, CPU throttle, scenarios, …
```

`npm run score` answers "are we better than before?" and takes 15–20 minutes; [docs/BENCHMARKS.md](docs/BENCHMARKS.md)
explains its rows. Run it with `--write` before a release. `npm run bench` compares two versions in more depth.
It loads the packaged extension into the test Chromium on generated pages shaped like YouTube's
Subscriptions feed (300 rows), Home (where the Library mounts), a watch page in a tracked course, and a
100-row playlist, with a seeded user (topics, stars, blocked creators, read rows), then appends rows the
way infinite scroll does. Per page it reports: how long until LearnTube **settles** (from navigation to
its last script or the last style/layout pass it caused), the **extension's script time** (CPU-profile
samples from its own files), **style + layout** time, the same per appended batch, and chrome.storage
calls. Every number is a median with its interquartile range over many fresh-tab runs; `--compare` says
for each whether the difference is beyond the run-to-run noise. A full run takes about 15–20 minutes;
close heavy apps first. The table prints to the terminal and the raw data lands in `dist/bench/`.

Never compare numbers from two separate runs: the same code measured twice can differ by several
percent when the machine is busier. Only a `--compare` run, which alternates the two versions, tells
you whether a change made a difference.

The pages only imitate YouTube's structure (no YouTube script runs; requests never leave the machine).
Use the numbers to see relative cost and regressions between versions, not as what users see on the
real site.

**Counting work (about a minute, not part of CI).** Milliseconds change with whatever else the computer
is doing. These counts hardly do, so they show a slowdown of a few percent:

```sh
npm run count                             # every page once, next to v1.3.0
npm run count -- --runs 4 --top 20        # usual and worst of four runs, and the busiest functions and rules
npm run count -- --check                  # fails when a count passes its limit in scripts/count-targets.json
npm run count -- --scenario watch --from ../other-checkout    # one page, with another version's files
```

A step is one function call or one branch taken in LearnTube's own scripts. `load`, `batch` (rows added
by scrolling), `idle` (three seconds of nothing), `input` (scrolling, moving the mouse, a key),
`playing` (two seconds of a video's controls moving) and `pageChange` (leaving a page and coming back)
are steps. `lookups`, `writes` and `measures` are element searches, attribute writes and size reads;
`forcedLayouts` are layouts Chrome had to do early because LearnTube asked for a size; `leftNodes` and
`leftListeners` are what a page change leaves in memory; `storedKB` is what is saved; `styleTries` is how
often Chrome tried one of LearnTube's style rules. Go by the worst of several runs. A step is not a
unit of time, so check a change that matters with `npm run bench` as well.

One stylesheet rule came out of these measurements, and `npm run lint` enforces it: **do not end a
selector in a bare `:is(…)` or `:where(…)`**, as in `html.yt-rework ytd-browse :is(.a, .b)`. Chrome
files each rule under the class, id or tag of its last part and tries it only on elements that have
one. A last part that is only `:is()` has none, so the rule is tried on every element at every style
recalculation; twenty such rules cost about 6% of the style and layout time on Subscriptions. Write
the alternatives as a list (`… .a, … .b`). `:is()` takes the specificity of its most specific
alternative, so an alternative that is a tag loses one class when written out: where it sat beside a
class, start that selector with `:root.yt-rework` instead of `html.yt-rework` (the same element, one
class more and one tag less), which is why nine selectors in the stylesheet begin that way.

## Working on several branches at once
`main` takes each pull request as **one new squashed commit**. A branch that was started from another
unmerged branch still carries the old commits, so git sees the same change twice and reports conflicts
in files nobody touched twice. This happened with #121 and #122. To keep it from happening again:

1. Start every branch and worktree from `origin/main`, never from another unmerged branch.
2. Do not edit `manifest.json`'s version, the log in this file or `PRIVACY.md` in a side branch.
   Write those lines last, when that branch is the next one to merge.
3. Merge one branch at a time. Right after each merge, run the check below and update every branch it
   names, before writing more code in it.
4. Do not leave a large branch waiting. If something must be split out of it, merge the split-out part
   and update the large branch the same hour.

```sh
npm run branches    # every local branch and worktree: does it merge cleanly, and if not, the command that fixes it
```

## 2. Bump the version
In `manifest.json`, raise `"version"` — e.g. `1.1.0` → `1.1.1` for a fix, `1.2.0` for a feature.
The store **rejects** an upload whose version isn't higher than the live one. CI fails a pull request
that changes a file that ships without raising the version; one that changes only docs, scripts or
workflows needs no bump.

## 3. Merge the pull request
`main` is protected: it takes changes only through a pull request whose **CI passed** check is green,
and a direct `git push origin main` is refused. Commit the version bump on a branch, then:

```sh
git push -u origin <branch>
gh pr create --fill                    # CI runs; Claude leaves a review if its secret is set
gh pr merge --squash --delete-branch   # once CI passed is green
```

The squashed commit takes the pull request's title, and so does the GitHub release, so title it
`v<version> — what changed`. The release notes are that version's entry under **Shipped so far**, so
write it in the same pull request.

Keep `README.md`, `docs/FEATURES.md` and `PRIVACY.md` in sync whenever behavior or permissions change — and add the new
surface to the dropdown in `.github/ISSUE_TEMPLATE/layout-breakage.yml` if the release adds one.

When the version is new, the CI run on `main` tests one zip and then waits for you. When it isn't, the
run ends after the checks and nothing is released. The one-time setup is in
[docs/RELEASE-SETUP.md](docs/RELEASE-SETUP.md).

## 4. Test the zip
Open the run on GitHub: **Actions** → **CI** → the run marked **Waiting**. Its summary has the download
link, the version and the zip's sha256. To check your copy: `shasum -a 256 learntube-<version>.zip`.

Unzip to a temp folder → **Load unpacked** → **hard-reload every open YouTube tab** (a reloaded
extension does not re-inject its CSS into tabs that are already open — a stale tab has burned a
whole review round before; since 1.2.24 such a tab also says "reload this tab") → walk the key
flows: master toggle, every per-surface switch (each hide off hands that piece back to native YouTube; the feed-button and start-page
switches turn off LearnTube's own additions), truly native search (zero LearnTube DOM/CSS on
`/results` — results load at YouTube's own speed, blocked channels can still appear there, and the
**⋮** menu offers no Block row there; the one exception is the Shorts switch — with it on, Shorts
shelves and Shorts results are hidden there too via pure CSS), Library home, **Show
feed** (Peek) in both List and Grid, **Block this channel** from YouTube's own **⋮** menu on a home or
Peek card / watch-page sidebar (and confirm it's a no-op inside a playlist, on Subscriptions, and
on a channel's own page) plus unblock from the popup's Blocked list, adding a playlist by pasting its
link into the Library or with the playlist page's **＋ Add to LearnTube** button and checking it
hydrates title/lectures right away (and that the button still shows up when you land on the playlist
via Back/Forward from a channel page — e.g. playlist → its `by <channel>` link → Back — not only by
search), Subscriptions
inbox (stars / VIP / overflow, **in both light and dark mode**), in-feed ad rows
(absent from the Subscriptions inbox and from Peek **List**, still there in Peek **Grid** and with the
master off), a course view (including a manual lecture tick /
un-tick), a topic watch page (centered player + focus strip, **Up next ▾** and **← Previous lecture**),
the `/shorts/` redirect, the speed control (on a plain video AND a course lecture: **+**
to 4×, **−** to 0.25×, click the readout to reset to 1×, confirm the speed survives going
Library → another video, press **]** / **[** and confirm they step it too — and that typing them in
the search box does not — then flip the popup switch off and confirm the control and the keys both go),
and **master OFF restores native YouTube** (no `data-ytr-*` attribute left anywhere, `<html>`
included). To check, open the console on the YouTube tab — **View → Developer → JavaScript Console**
(Cmd+Option+J on a Mac, Ctrl+Shift+J on Windows) — leave the context dropdown at the top of the
console on **top** (the page itself, not LearnTube), paste this and press Enter; it should print
`0`. The first time you paste into the console Chrome blocks it: type `allow pasting`, press Enter,
then paste again.
`[...document.querySelectorAll('*')].filter(e => [...e.attributes].some(a => a.name.startsWith('data-ytr'))).length`

Then the behaviours added in 1.2.13 – 1.2.28 (use both profiles — Premium/dark/old watch layout and
non-Premium/light/new watch layout with ads — where it matters):

- **Playlist progress from `/playlist`** — open a tracked course's playlist page: the Library card's
  watched count matches YouTube's own red bars, in YouTube's order. On a list longer than 100, scroll
  to the end once and confirm the course view lists every lecture in order. Opening an *untracked*
  playlist (or a video in one) records nothing.
- **Side panels** — on a plain video and on a course lecture, open chapters, the transcript, the full
  description (and live chat on a stream): each opens beside the player and closes again. With none
  open, the player is centered — no left shift, no blank strip on the right (new layout especially),
  and at laptop widths too: around 1050–1300px the gaps either side of it are equal.
- **Speed during ads** (non-Premium) — set 1.5×, open a video with a pre-roll: the ad runs at normal
  speed, the control dims ("Speed returns after the ad"), **+ / −** and **[ ]** do nothing; when the
  ad ends the video is back at 1.5×. Also: visit a channel page with a trailer, then a video — the
  readout and the real playback speed (the player's ⚙ gear → **Playback speed**) agree.
- **Inbox after scrolling** — scroll Subscriptions down three or four times: every new row has stars,
  **···** and read-dimming, VIP filters them, archived rows stay gone. A collab row ("X and 2 more")
  has no star, but its **···** works.
- **＋ Add to LearnTube** — on a playlist page (wide window and ~1100px) the button sits on its own
  line under the header's buttons; YouTube's **⋮** stays inside the card; opening the panel and typing
  doesn't slide the header title sideways; the panel stays on screen. Still there after
  playlist → `by <channel>` → Back. After adding, "Added ✓" shows right beside the button, over none
  of YouTube's own buttons. Tab to the button: a clear focus ring. In a right-to-left YouTube
  (العربية or עברית) the panel opens on screen, under the button, and reads left-to-right.
- **Library typing kept** — half-type a new topic name (or paste a course link, or open a card's
  **···** menu), then play a lecture of a tracked course in another tab: counts update, what you typed
  (and the caret) stays.
- **Shorts link → the video** — open `youtube.com/shorts/<id>`: it plays in the normal watch page,
  Back doesn't bounce into the Short; a bare `/shorts` goes Home.
- **In-app navigation** — Continue, Resume, a lecture row, Next, Previous, an Up next title: the page
  switches without a full page load (about as fast as YouTube's own Next button). **‹ Back to
  <topic>** opens that course with the video stopped and no miniplayer. Ctrl/Cmd-click and middle-click
  still open a new tab.
- **Update notice** — with a YouTube tab open, reload (↻) or disable the extension, then star a creator
  or navigate in that tab: the line "LearnTube was updated or turned off — reload this tab." appears
  with **Reload** — at the foot of the page, or at the top on a video page, clear of the player's
  controls while the page is scrolled to the top (scrolled down, it can sit over the player; a click
  dismisses it) — and nothing throws in the console.
- **Peek Grid** — three cards across from a ~900px window up, in both profiles; List unchanged.
- **Frosted band** — logged-in Home showing the Library: scroll a little; the top of the Library (or
  the open course) is not hidden under a blank blurred band.
- **Top-of-feed banner ad** (non-Premium) — **Show feed**: in List it isn't drawn; in Grid it lines up
  with the cards and its "Sponsored" labels stay visible at every window width; with the master off
  it's YouTube's own.
- **Other languages** — switch YouTube's language (e.g. 日本語, Nederlands): the Shorts sidebar and
  mini-guide entries and a channel's Shorts tab stay hidden; with **Simplify the top bar** on, Create
  is gone too.
- **Theater wordmark** — light theme, press **t** on a video: the LearnTube wordmark stays readable
  on YouTube's dark theater masthead.
- **Steady focus strip** — on a course lecture, open **Up next ▾**, scroll its list and Tab onto a
  pill while the video loads: the list keeps its scroll, focus stays put, and no click is lost.
- **Peek after Back to topic** — **Show feed** in the Library, play a lecture, then **‹ Back to
  <topic>**: the course opens with the feed put away.

## 5. Approve or reject
On the same page press **Review deployments**, tick **chrome-web-store**, then:

- **Approve and deploy** — GitHub checks that no newer version came out while you tested, tags the tested
  commit, makes the release with that same zip attached, uploads it to the Chrome Web Store and sends
  it to Google for review. If the store upload is switched off, it stops after the release and you
  upload the zip from the release by hand.
- **Reject** — nothing is tagged, released or uploaded. The run shows as failed; that is expected.

A run can wait 30 days. If several versions are waiting, approve the newest and reject the others; an older
one can't be released after a newer one. Fill in anything new on the store's **Store listing** and
**Privacy** tabs before you approve: the upload can't do that part.

**If a job fails after you approved,** read its error, fix the cause, and press **Re-run jobs** →
**Re-run failed jobs**. It asks for approval again and does only what is missing: an existing tag,
release, upload or submission is kept. Don't choose **Re-run all jobs**: that builds a different zip, so
it releases nothing. A common cause is that Google is still reviewing the version before; wait for it.
GitHub allows re-runs for 30 days after the merge; after that, upload the release's zip by hand.

While a version is waiting, don't merge a change to a workflow file (Dependabot's action updates are such
changes). GitHub then refuses to let the older run make its tag; the error says what to do.

## 6. After Google accepts it
The new version goes live by itself. Since 1.2.21 the manifest's `minimum_chrome_version` is **111** (the
in-page `spa-nav.js` script needs it); a browser older than that won't receive the update.

**Once the store update has landed** (this can't be checked at step 4: the unpacked copy has a
different extension id, so its storage is separate and starts empty) — on a Chrome profile that had
the store version installed and in use:

- **Storage split + old-device safety** — after the profile updates itself to the new version, your
  topics, stars, blocks and switches are all still there. To look at the stored items: click the
  LearnTube toolbar icon, right-click inside the popup → **Inspect**, open the **Console** tab, and run
  `chrome.storage.sync.get(null, console.log)` — it shows `settings` plus an item for each kind you
  have data in (`topics`, `stars`, `blocked`). A second browser synced to the same Google account and
  still on an older store version (before 1.2.22) keeps seeing its topics/stars/blocks after this one
  changes them.

## If a bad version ships
- **Google hasn't accepted it yet:** in the [Developer Dashboard](https://chrome.google.com/webstore/devconsole) open
  LearnTube → **Status** and cancel the review. Then fix it and release a higher version.
- **It is live and badly broken:** roll back. In the dashboard open **Package** → **Roll back to previous
  version**, and give a reason and a new version number. The version before goes live again within about a
  minute, without a review.
- **It is live and slightly broken:** release a fix with a higher version. It goes through review as usual.

What a rollback can't do ([Google's page](https://developer.chrome.com/docs/webstore/rollback)):

- It goes back **one** version. A second rollback returns to the bad one.
- It needs a version number higher than the live one, and it uses that number up. If 1.4.1 is bad and you
  roll back as 1.4.2, the next release from this repository must be 1.4.3 or higher.
- It throws away any version that is waiting for review; send that one again afterwards.
- It changes only the extension, not what is saved in people's browsers. If the bad version changed how
  data is saved, the older one may not read it, so try that locally first.
- Browsers fetch it on their usual update schedule, not at once.
- GitHub doesn't change: the bad tag and release stay. Mark that release as a pre-release and say so in it.

The store's API can do the same with `POST …/items/<id>:rollback`, which takes `targetCrxVersion` (a version that
was published before), `newVersion` and `rollbackReason`, and has a `validateOnly` dry run. No workflow here calls it:
the dashboard button is quicker, and a rollback should be a person's decision.

## Releasing by hand
Only for when GitHub Actions can't do it, or while the store upload is switched off. Use a zip that was
tested: the one attached to the GitHub release, or else the one under **Artifacts** on the run's page. Only
when there is neither, switch to the commit you are releasing and, from the repo root, package **only** the
runtime set (replace `<version>`):

```sh
rm -f learntube-<version>.zip
zip -rq learntube-<version>.zip manifest.json content.js spa-nav.js subscriptions-list.css popup.html popup.js icons -x "*.DS_Store"
unzip -l learntube-<version>.zip   # sanity check: the 6 files + icons/ (4 PNGs), nothing else
# every file the manifest names (plus popup.js, which popup.html loads) must be inside — prints nothing when complete:
for f in $(grep -oE '"[^"]+\.(js|css|html|png)"' manifest.json | tr -d '"' | sort -u) popup.js; do unzip -l learntube-<version>.zip "$f" >/dev/null || echo "MISSING $f"; done
```

Chrome refuses to load a package whose manifest names a missing file — `spa-nav.js` (the in-page
navigation script added in 1.2.21) is the easy one to forget. If a release adds a file to
`manifest.json` or `popup.html`, add it to the `zip` line too — CI reads that line and fails when a
shipped file is missing from it.

Then in the Developer Dashboard → **LearnTube** → **Package** → **Upload new package** → fill anything new in
the listing → **Submit for review**. (The manifest `description` field max is **132 characters**.) If the
release is missing too, tag the commit the zip was built from (the run's summary names it), not whatever
`main` is now:

```sh
git fetch origin
git tag v<version> <commit>
git push origin v<version>
gh release create v<version> learntube-<version>.zip --title "v<version>" --notes "What changed in this version."
```

## Shipped so far

- **v1.3.7** (23 December 2026) — The same extension as v1.3.6 with a new number, and the first version that
  GitHub sends to the Chrome Web Store itself once it is approved. The store had v1.2.70 until now, so this
  is what is new for people who installed LearnTube there:

  - **Organize a course** — drag lectures, playlists and topics by their dots, or use **Organize ▾** to sort a
    playlist, move it or remove it with **Undo**. Continue, Previous, Next, Up next and autoplay follow your
    order.
  - **Videos open at once** — a clicked video shows its place, title and picture while YouTube loads the rest.
  - **Faster pages** — LearnTube's own work on a page load, from v1.2.70: Subscriptions 26.9 to 15.0 ms, a
    playlist page 47.8 to 8.4 ms, a lecture page 15.6 to 11.1 ms, Home 8.4 to 6.9 ms.
  - **YouTube's new watch page** — its new column of buttons no longer covers the fullscreen button or
    **Next lecture**, and holiday logos no longer show through the LearnTube wordmark.
  - **Blocking** — **Block this channel** stays inside YouTube's menu, blocked channels are listed by name, and a
    reused Home card no longer leaves an empty gap.

  Permissions are unchanged, so Chrome asks for nothing new. Tested on the real YouTube signed out only.
- **v1.3.6** (23 December 2026; released as `v1.3.6`) — Every page opens with less work, Subscriptions and
  playlists most, and the numbers now live in the repository. **Subscriptions:** LearnTube's controls are
  made for the first 24 videos and for rows within about a screen and a half of view; the rest are made as
  you scroll to them. Before, a feed whose rows arrived before your saved data was gone over twice.
  **Starting:** the start-up work runs once, when both kinds of saved data are there, instead of once for
  each; blocked channels are still hidden the moment the settings arrive. The playlist button no longer
  makes Chrome recalculate the page's styles, and Home's part of the page is looked for only where YouTube
  keeps it instead of in the whole page. **Result,** v1.3.5 to v1.3.6: Subscriptions 23.0 to 15.0 ms,
  playlist page 16.4 to 8.4, lecture page 14.6 to 11.1, Home 8.3 to 6.9, 50 more Subscriptions rows 1.6 to 0.3.
  **Numbers:** `npm run score` times old releases and your copy side by side and writes
  [docs/BENCHMARKS.md](docs/BENCHMARKS.md), next to the counted steps. Checked against v1.3.5 with random
  feeds, 23 ways a blocked video could show, dragging, opening videos and side panels on the real site
  signed out, and by two separate reviews. Signed-in pages were not checked.
- **v1.3.5** (23 December 2026; released as `v1.3.5`) — Opening a video answers the click at once, and
  reordering a course moves with your hand. **Opening:** YouTube needs about a quarter of a second before
  its watch page shows, with or without LearnTube, and until then nothing on the screen moved. Now the
  video's place, its thumbnail when the page has it, and its title are drawn first, where YouTube will put
  them, and make way when the page and the video are there. On the real site the screen changes about 12 to
  100 ms after a click instead of 200 to 340. Not drawn for a new tab, when watch suggestions are shown, or
  with LearnTube off. The one-column layout is in place before the watch page opens, so the player is no
  longer resized as it appears. **Reordering:** the lecture, playlist or topic card you drag follows the
  pointer, the others slide out of its way, and the page scrolls near its top and bottom edges. A drop is
  on screen in about 5 ms instead of 31 to 50, and the course is no longer drawn again after it (it was,
  once or twice). Alt+Up/Down and the menu's move work the same way. If a move can't be saved it slides
  back and says so. The course's data is still saved in one or two writes. Checked on the real site signed
  out, with random moves against a simple model, and by two separate reviews.
- **v1.3.4** (23 December 2026; released as `v1.3.5`) — Changing pages is much lighter, and the playlist button
  no longer slows a playlist page down. LearnTube used to check every row again on each page change; now
  a page's rows are checked again only when that page changed, and a course's rows are kept while you
  visit another page. Steps for leaving a page and coming back, v1.3.0 to v1.3.4: playlist 57,304 to
  988, lecture 18,964 to 1,111, Home 4,882 to 469, Home feed 6,545 to 504, Subscriptions 59,996 to 410.
  Placing the playlist button made Chrome lay the whole page out about ten times per load; it now does
  so zero times. Loading, usual and worst of three runs against v1.3.0: playlist and lecture pages 6
  times less work, Home feed 7, Home 5, Subscriptions 4 (2 in the worst run). Not five times lower:
  saving (the progress of a course is still saved at once, so that none is lost), the size of the files,
  and some lookups and writes. A Subscriptions row no longer gets two marks that nothing used. A course
  is read once the page is parsed, or after a second and a half on a slow page. `npm run count` covers
  page changes, idle time, playback, saving, forced layouts and memory, next to v1.3.0. Checked against
  v1.3.3 with random feeds, playlists and page changes, by a separate review that tried to break it, and
  on the real site signed out. Signed-in pages were not checked.
- **v1.3.3** (23 December 2026; released as `v1.3.5`) — LearnTube's script does much less work, and an
  empty gap on Home is fixed. A row is read once, and again only when it is new or changed; a
  course's rows are kept until they change; the size of a synced item is counted by Chrome's own code.
  Work while a test page loads (`npm run count`, v1.3.0, then v1.3.3 as the usual and the worst of
  eight runs; how much depends on when LearnTube starts while YouTube is still adding rows):
  Subscriptions 123,219, now 32,000 (58,000); playlist page 82,212, now 13,000 (24,000); lecture page
  72,794, now 11,300 (19,000); Home 53,899, now 11,500 (11,500); Home feed 51,858, now 7,550 (7,560).
  `npm run count -- --check` fails when a count passes the limits in `scripts/count-targets.json`;
  count a change several times, because one run can miss a slow load. On Subscriptions, star buttons are now made only for rows within about a screen of
  view. Fixed: when YouTube reused the Home card of a blocked collab for a video that is not blocked,
  the card stayed hidden and left a gap. Checked with random feeds (blocked, reused
  and late rows), and by walking the real site signed out: playlist, hashtag, lecture, Library,
  organizing, side panels, menus and autoplay. Signed-in pages were not walked.
- **v1.3.2** (23 December 2026; released as `v1.3.5`) — Panels beside a video open again. v1.3.1 broke them:
  one of its shortened style rules looked for an open panel in the wrong place, so the side column
  stayed hidden and Description, Chapters, the transcript and sometimes live chat opened with no
  width. The comparison made for v1.3.1 never had a panel open, so it did not show this. v1.3.2 goes
  back to the v1.3.0 style sheet and changes only the twelve selectors that cost the most; the merging of
  repeated rules in v1.3.1 is undone. Rule tries on the test pages, v1.3.0 to v1.3.2: Subscriptions
  298,390 to 83,530, playlist page 294,872 to 36,615, lecture page 58,422 to 281, Home 43,305 to
  1,106. Every selector of the old and the new sheet was also turned into elements it matches (and
  elements its exceptions exclude) and compared; only the selectors changed on purpose differ. The
  smoke test now opens a panel and live chat.
- **v1.3.1** (23 December 2026; released as `v1.3.5`) — Pages do far less style work, and look the same.
  Chrome files each style rule under the last thing its selector names. Some of LearnTube's rules
  named nothing there (`> *`, `:has(…)`), so Chrome tried them on every element of every page, also on
  pages they were not meant for. They now name the element. Counted on the test pages with
  `npm run count`, rule tries fell from 298,390 to 39,033 on Subscriptions, 294,872 to 15,926 on a
  playlist page, 58,422 to 1,446 on a lecture page and 43,305 to 2,586 on Home. Repeated rules are
  merged: the style sheet went from 102 KB to 84 KB. Every computed style of every element was compared between
  the old and the new sheet on the test pages (dark, narrow, right-to-left, reduced motion, hover,
  focus, menus open) and on six real YouTube pages, signed out. The only difference is on rows of
  blocked channels in the Home feed's List view, which were hidden before and still are.
- **v1.3.0** (23 December 2026; released as `v1.3.5`) — Playlists in a course can be organized. **Organize ▾** beside each
  playlist sorts its lectures (YouTube's order, reversed, by the number in the title, or your own by
  dragging or Alt+↑ / Alt+↓), moves the playlist up or down, and removes it with Undo. Continue,
  Resume, Previous, Next and Up next follow that order. So does autoplay: on the real site YouTube
  went on to its own next video when a lecture ended, whatever order the course was in.
- **v1.2.71** (23 December 2026; released as `v1.3.5`) — LearnTube fits YouTube's new watch page, and
  YouTube's holiday logos no longer draw through the wordmark. YouTube's logo has a second part for
  drawings and animations, which LearnTube did not hide; it does now, and the slide-out menu shows the
  wordmark too. YouTube is rolling out a watch page with a column of buttons at the right edge. There
  the column covered the fullscreen button and part of **Next lecture**, and its Comments, More videos
  and Playlist buttons opened panels LearnTube hides. The player now leaves the column its own space
  and only the working buttons stay. A video that LearnTube first met in the watch page's playlist
  panel was put at the end of the course (9, 8, … 1, 10); it now takes its place in the playlist. Also
  fixed on the real site: "Block this channel" could sit outside the visible part of YouTube's menu;
  the player's controls shrank after a video ended; YouTube's playlist panel came back in a narrow
  window; the Comments pop-up on a playlist page was empty; Up next could open below the edge of the
  window; and the popup listed some blocked channels by a raw id (UC…). A channel blocked from now on
  is listed by its name on the device it was blocked on. Less work: the Library is no longer rebuilt
  on every progress save while another page is showing; tooltips and pop-ups no longer make LearnTube
  measure the page; and a row whose data names no channel is asked about once instead of on every
  pass. The VIP filter and the all-Shorts line recognise the new name of YouTube's "load more"
  element, which so far only playlist pages use.
- **v1.2.70** (7 December 2026; released as `v1.2.70`) — Blocking a channel now holds on
  every page. A channel goes by two names, its @handle and its id (UC…), and a block was saved under
  one of them. So a hashtag page, which names channels only by id, still showed a channel blocked
  anywhere else, and the popup could list one channel twice. A new block now saves both names when
  the row gives them. A block saved before this keeps working by the name it has and gains the other
  name the first time LearnTube sees one of that channel's videos on a page that gives both (Home, a
  browse page, the watch sidebar); to learn it, LearnTube asks YouTube's in-page data about that
  row, each row once and at most three rows per tab for each such block. That save is made in the
  background, at most once every 10 seconds per tab, with no message and no network request, and it
  always leaves room for new blocks. On the real site, a channel blocked from a lecture's sidebar
  went from 7 of 7 videos still showing on a hashtag page to 0 of 7, and a block saved the old way
  did the same after one lecture page was opened. Older LearnTube versions on other devices keep
  reading the list and block by the name in each key. The popup lists a channel once (twice only
  until its two old blocks have become one) and Unblock removes it under both names. A block with
  both names takes more room: about 138 channels fit with both names (15-character handles); past
  that, a new block drops the second name of the oldest ones, so the list still holds about 221 as
  before. Blocking a channel again after it changed its @handle now saves the new one. Two gaps are
  left and written down: a hashtag page still shows a channel saved only by its @handle until one of
  its videos has been seen on another page, and a channel blocked only from a hashtag row is not
  matched on sidebar playlist and course rows until its @handle has been seen once. Read rows in the
  inbox stay dimmed by the owner's choice (#107), which FEATURES.md now says.
- **v1.2.69** (7 December 2026; released as `v1.2.70`) — A small cost is gone from every
  page load. The "Block this channel" menu keeps a debug log, and to decide how loudly to log it
  read YouTube's stored settings (localStorage) while each page was still loading. When LearnTube
  happened to be the first script to ask, the browser loaded that whole store on the spot: on the
  real Home page that took 15 to 21 ms in 2 of 8 loads. The log now looks at that setting only when
  you click inside a video row, so page load never touches it. On the real Home page LearnTube's
  script per load went from about 3 ms (slowest 16 ms) to about 1.5 ms (slowest 3 ms).
- **v1.2.68** (7 December 2026; released as `v1.2.70`) — Archive in the Subscriptions inbox
  can be undone, and each row's "···" button names its video. Archive used to hide a row at once and
  for good, with no message and no way back, so one mis-click lost the video. It now shows the line
  at the foot of the page that Save to topic uses, "Archived" with the video's title and an Undo
  button, for 8 seconds; Undo puts the row back where it was with keyboard focus on it, and a second
  click of a double-click no longer lands on the row that moved up under the pointer. If the archive
  cannot be saved, the row comes back and a line says so. For a screen reader, every "···" button
  used to be called "Row actions"; each is now "Actions for" and the video's title, and so is its
  menu. Naming the buttons costs about 1.3 ms when Subscriptions loads and 0.3 ms per 50 new rows.
- **v1.2.67** (6 December 2026; released as `v1.2.70`) — Blocking a channel now works on
  the watch-page sidebar and on hashtag pages as YouTube draws them today. On the real page 59 of 60
  sidebar rows carry no link to their channel, only its name as text, so a blocked channel's videos
  stayed and "Block this channel" was not offered on them; and on a hashtag page the menu item was
  offered and saved the block, but the rows stayed. For rows with no channel link, LearnTube's
  in-page script now reads which channel the row belongs to from YouTube's own data for that row,
  only when asked: when at least one channel is blocked, or when a row's menu is opened. Hashtag
  pages and other browse pages are read like Home. A channel is matched by its @handle or its id,
  whichever a row gives. On the real page a blocked channel's sidebar rows went from 0 of 14 hidden
  to 15 of 15, later-loaded rows included. One gap is left and written down: a hashtag page names a
  channel only by its id, so a channel blocked elsewhere can still show there until it is blocked
  once from a hashtag row.
- **v1.2.66** (6 December 2026; released as `v1.2.70`) — Faint text and focus marks now
  meet the WCAG AA contrast minimum. A measurement of everything LearnTube draws found 153 pieces of
  text and 9 keyboard-focus marks below it: the faint grey used for counts, labels and placeholders
  (2.8:1 in dark, 3.3:1 in light), the light-mode green used for links and under white button text
  (as low as 2.8:1), the drag grip on topic cards, and the Add panel on playlist pages, whose
  focused row was marked by a tint alone (1.1:1). The grey and the light-mode green are a shade
  stronger, the Add panel's rows, field and button and the Block item in YouTube's menu get the same
  focus ring as the rest of LearnTube, and a read row in the inbox comes to full strength under the
  pointer, as it already did on keyboard focus, so its stars and "···" can be read. One thing is
  left as a choice about the look (#107): a read row is dimmed on purpose, so at rest its text stays
  below the minimum.
- **v1.2.65** (6 December 2026; released as `v1.2.70`) — Two small Library fixes. In an
  empty Library, a double-click or a second Enter on Add in the "Paste a YouTube playlist link" box
  created two identical topics; it now creates one. And with Home open in two tabs, choosing List in
  one switched the other tab's feed to a list but left its Grid button shown as pressed, and since
  v1.2.54 clicking List there did nothing; the two buttons now follow the view in every tab.
- **v1.2.64** (6 December 2026; released as `v1.2.70`) — The popup tells a screen reader
  what the speed-key buttons are doing, and its section titles are headings. Pressing "Speed up key"
  or "Slow down key" showed "press a key…" but nothing was announced and the button's name did not
  change. The name now says "press a key now. Escape cancels.", and a hidden status line says the
  same, then says the new key or that nothing changed. A capture also ends when focus leaves the
  button; before, it stayed armed. "While LearnTube is on" and "Blocked" are now real headings, so a
  screen-reader user can jump between the sections. Nothing looks different: the popup's pixels are
  unchanged in light and dark.
- **v1.2.63** (6 December 2026; released as `v1.2.70`) — A page left with nothing but
  Shorts now says so and stops loading. With Hide Shorts on, a search with YouTube's Shorts filter,
  a hashtag's Shorts page and a channel's Shorts tab were blank, and YouTube kept loading Shorts
  nobody could see: on the real search page 80 hidden Shorts became 638 in ten seconds. One line now
  says "Everything here is a Short, and Hide Shorts is on. Turn it off in the LearnTube popup to see
  them.", and loading pauses. The line goes as soon as anything else is there to show, when you
  leave the page, or when Hide Shorts or LearnTube is switched off. A page with anything else on it
  is not touched.
- **v1.2.62** (6 December 2026; released as `v1.2.70`) — A blocked channel's videos stay
  hidden when YouTube adds them later. Rows were read for about 5 seconds after a page opened or the
  Blocked list changed, and anything YouTube added after that was shown: every "load more" of the
  watch-page sidebar when suggestions are switched on, and of grid pages. LearnTube now reads each
  new batch of rows as it arrives, and reads a row again when YouTube reuses it for another channel.
  With nothing blocked, or with the sidebar hidden, nothing extra runs.
- **v1.2.61** (6 December 2026; released as `v1.2.70`) — The ★ VIP filter on Subscriptions
  no longer makes YouTube load the whole feed. The filter hides every row from a creator with fewer
  than 4 stars, so YouTube's loader stayed on screen and kept fetching: on the real page 206 rows
  became 1,007 within seconds, with nothing shown. With no creator rated 4 or 5, the page now says
  so and loads nothing. Otherwise, once 300 more videos have loaded without you scrolling, loading
  pauses and a line at the end says how many videos were looked through, with a Load more button.
  Scrolling down a list of VIP videos loads more as before.
- **v1.2.60** (6 December 2026; released as `v1.2.70`) — Three layout flaws in the
  Subscriptions list, found by testing on the real, signed-in page. YouTube's loading placeholders
  at the end of the list are now the size of a row; they were full-width slabs 739 px tall, 4,700 px
  of grey in all. The Home feed's list view gets the same fix. A row for a scheduled live stream is
  no longer 12 px taller than the others. Each star is now a 24 × 24 px button with 24 px between
  them (they were 14 × 12 px, 16.5 px apart), and "···" is 24 px tall; row height does not change.
- **v1.2.59** (5 December 2026; released as `v1.2.70`) — Keyboard focus stays clear of
  YouTube's top bar. At 200% zoom with many topics, Home in a row's "···" menu could put the first
  topic under the bar, and Escape could leave the "···" button hidden there; both are now scrolled
  into view below it. In the Library, a redraw caused by another tab no longer scrolls the page to a
  focused control that is hidden under the bar.
- **v1.2.58** (5 December 2026; released as `v1.2.70`) — Saved videos: six fixes from a
  second review. A double-click, or two quick clicks, on Remove in the Library removes one video,
  and its Undo still works. Undo always puts the video back, in its old place with its title and
  tick, even in a topic that holds more than 50; when a topic is over the limit, the message says
  how many it holds and how many to remove. A saved row's "···" button keeps its "(saved)" name when
  YouTube redraws the row. If the topic was deleted in another tab, Undo and the menu say so instead
  of doing nothing. After a Remove, a Library redraw no longer pulls focus back or scrolls the page
  once you have moved on. The confirmation sits after the lecture row, never inside a link, and
  stays put while the Library redraws, so a screen reader announces it once.
- **v1.2.57** (5 December 2026; released as `v1.2.70`) — Subscriptions stays light while
  you use it. Once the page has settled, a change inside one or a few rows (a thumbnail loading, a
  hover preview, a badge) used to make LearnTube go over all of the page's rows again, about 3 ms
  each time on a page of 500 rows. Now it re-reads only the rows that changed. In a test with 40
  such changes in 20 seconds, LearnTube's script time fell from about 113 ms to about 3.5 ms.
  Anything bigger, such as new rows, a change in your stars, read or saved videos, or navigation,
  still goes over the whole page as before. Nothing a user sees changes.
- **v1.2.56** (5 December 2026; released as `v1.2.70`) — In the Library, a control that
  gets keyboard focus after the page is redrawn is scrolled into view, clear of YouTube's top bar.
  Before, pressing "‹ Library" in a course near the end of a long list left focus on a topic card
  below the window, and opening a long course from the keyboard left focus on "‹ Library" above it.
  Escape on a topic card's menu does the same for the menu button. A redraw caused by another tab
  does not scroll the page unless the focused control was already on screen. On a lecture page, the
  "‹ Back to" link and the Up next rows now show the same focus ring as LearnTube's other controls,
  in light and dark.
- **v1.2.55** (5 December 2026; released as `v1.2.70`) — Faster Subscriptions, playlist and
  lecture pages. Three style rules that the browser had to try against every element of the feed at
  every style pass are written so it can rule most elements out at once; each Subscriptions row's
  star control is copied from one already built instead of being assembled piece by piece; and the
  playlist scrape no longer searches the whole page for an id such as #thumbnail when it looks
  inside one row, which on a lecture page (where YouTube repeats those ids in every row of the
  playlist panel) cut LearnTube's script time on load by about an eighth. Nothing a user sees
  changes.
- **v1.2.54** (5 December 2026; released as `v1.2.70`) — Holding Enter on one of
  LearnTube's controls now acts once. Since v1.2.33 to v1.2.41 keyboard focus stays on, or moves
  next to, the control just used, so every repeat of a held Enter was another click: on a row's
  "···" button it saved the video to the first topic, after Archive it changed the next row's
  creator rating, in the popup it unblocked every channel on the Blocked list, on List/Grid it made
  over a hundred synced writes and ran into Chrome's write limit, and it flipped a lecture tick, a
  topic card, the playlist page's Add panel and the Show feed pill again and again. A repeated Enter
  (not a second press) inside LearnTube's own controls is now dropped; Space, typing and input
  methods are unaffected, and YouTube's own controls are untouched. After Archive from the keyboard,
  focus goes to the next row's "···" button instead of its first star. Choosing the view that is
  already chosen writes nothing. In a long "···" menu the focused item is kept in view. A menu left
  open on a Subscriptions page that is hidden behind another page is closed, and no longer swallows
  the first Escape. Tested on stub pages with generated key repeats, not with a physical keyboard on
  the real YouTube.
- **v1.2.53** (5 December 2026; released as `v1.2.70`) — A lecture that was ticked and then
  unticked under v1.2.35 or earlier now completes once it is watched. Those versions stored the
  untick as "not done" even for a lecture that had not been watched, and that mark was carried
  forward for ever, so the Library kept such a lecture open after the user watched it on YouTube.
  v1.2.36 stopped writing that record but did not repair the ones already stored. The stale mark is
  now dropped at the moment the lecture goes from not watched to watched. A lecture the user unticks
  after watching it stays unticked, as before. Tested on stub pages, including the upgrade from
  v1.2.28 in one profile.
- **v1.2.52** (5 December 2026; released as `v1.2.70`) — The check that keeps the helpers
  shared by the popup and the content script identical now covers the list of synced keys and the
  map of legacy settings fields. Both were on the "allowed to differ" list because the popup spelled
  two keys as plain strings, so a change to one copy would have gone unreported; they decide which
  synced items each side reads. The popup now writes both exactly as the content script does.
  Nothing a user can see changes.
- **v1.2.51** (5 December 2026; released as `v1.2.70`) — Videos saved from the inbox's
  "···" menu are now listed in the Library. Until now "Save to topic" stored the video's id in the
  topic and nothing ever showed it. A topic card counts them ("0 of 16 lectures · 2 saved"), and the
  course view has a "Saved videos" section, newest first, where each video can be opened, ticked
  done or removed (with Undo). In the menu a topic that already holds the video shows a ✓, and
  choosing it again takes the video out; a short line at the foot of the page confirms each change,
  and a saved row keeps a small dot on its "···" button. A topic holds at most 50 saved videos. The
  topic syncs the ids only; titles, creator names and done ticks stay on this device (local storage
  `saved`), so a video saved before this version or on another device is listed as "Saved video"
  until its watch page or its Subscriptions row is next seen. A click on the confirmation, on the
  menu's heading or separator, or on the space around the stars no longer opens the row's video (the
  last two were already so in v1.2.28). The Library side and the watch-page title were checked on
  the real YouTube, signed out; the inbox side on stub pages, with the row's title and creator
  selectors checked read-only on a real Subscriptions page.
- **v1.2.50** (5 December 2026; released as `v1.2.70`) — On a playlist page, the "Add to
  LearnTube" panel keeps keyboard focus where the user put it. If the topic that had focus was
  deleted in another tab, focus used to jump to the next topic in the list, so Enter filed the
  playlist under a topic the user never chose; it now goes to "+ New topic". The Add button of the
  "New topic" form is no longer disabled while it saves (it is marked busy and ignores a second
  press instead), so focus is not dropped to the page, and after a save that fails Enter can be
  pressed again. When the panel is redrawn because the topics changed elsewhere, a long list keeps
  its scroll position and the focused row stays in view; before, the list jumped back to the top
  with focus on a row that could not be seen. Tested on stub pages.
- **v1.2.49** (4 December 2026; released as `v1.2.70`) — On a Mac, the speed keys now work
  when the key is typed with Option. On layouts such as German, `[` and `]` are Option+5 and
  Option+6. Chrome reports Option as Alt, and LearnTube ignored every key pressed with Alt, so the
  default speed keys did nothing and could not be set in the popup. On a Mac, a key typed with
  Option is now accepted when it produces a single character; Windows and Linux are unchanged.
  Tested with simulated key presses, not on a real German keyboard.
- **v1.2.48** (4 December 2026; released as `v1.2.70`) — On Subscriptions and Home, a row
  that YouTube reuses for a different video is now read again. Until now the row kept the first
  video's read and archived marks and the first creator's stars and blocked state, and a star, Save
  or Archive click acted on the video that was no longer shown. LearnTube now watches each row it
  has marked for a changed link or changed contents, and a pass re-reads only the rows that changed.
  A reused row gets the new video's and creator's state, and an open "···" menu on it closes. If
  Save or Archive is clicked in a menu opened for the video that was just replaced, the menu closes
  and nothing is saved. Tested on stub pages only: whether the real YouTube reuses rows this way is
  not confirmed.
- **v1.2.47** (4 December 2026; released as `v1.2.70`) — Performance: a tracked playlist
  page costs less as it grows. LearnTube reads every row again each time YouTube adds a batch of
  100, and each row took up to 14 searches and two or three parses of its link, so every batch cost
  more than the one before. A row's link is now parsed once, and on a playlist page LearnTube
  remembers where each row's link, progress bar, title, duration and number are, searching a row
  again only when something inside it changed. The values are still read on every pass, and the
  stored progress is identical. In the benchmark the extension's script time per batch on a
  500-video playlist is 40.9% lower and grows by 1.00 ms per batch instead of 3.46; on load it
  measured about 16% lower, which was within run-to-run noise in the final run.
- **v1.2.46** (4 December 2026; released as `v1.2.70`) — Performance: the Subscriptions
  inbox does less work after a page loads. Listing the rows no longer uses a `:has()` selector, and
  on a page with a Shorts shelf the pass that decorates the rows no longer runs 15 times over four
  seconds: a Shorts row never becomes an inbox row, so the page never counted as finished. Once
  three passes in a row find nothing to do except Shorts rows, a tick now skips its pass unless a
  row was added, removed or given a new link. Every pass that does run happens when it did before,
  and the decorated rows are identical. In the benchmark the extension's script time on
  Subscriptions is 57.0% lower on load and 21.6% lower per batch of rows.
- **v1.2.45** (4 December 2026; released as `v1.2.70`) — Performance: the blocked-channel
  check skips a pass when nothing it reads has changed. After a page loads LearnTube checked every
  card against the block list 13 times over five seconds, and on a page that had stopped changing 12
  of those found exactly what the one before found. A check now runs only if a node was added or
  removed, an attribute it reads changed, or the path, the master switch or the block list moved,
  and it runs at the moment it would have run before. In the benchmark the extension's script time
  on load is 50.5% lower on Home, 8.4% lower on Subscriptions and 11.2% lower on a lecture page; the
  real YouTube keeps changing for longer after load, so the saving there will be smaller.
- **v1.2.44** (4 December 2026; released as `v1.2.70`) — Performance: twenty style rules no
  longer run against every element of the page. Each ended in a bare `:is(a, b, …)`, which gives
  Chrome no class, id or tag to file the rule under, so it tried the rule on every element at every
  style recalculation. They are now plain selector lists with the same declarations, order and
  specificity (nine of them start with `:root.yt-rework` to keep it), and every element's computed
  style is unchanged. In the benchmark, style and layout work is 4.9% lower on load and 7.3% lower
  per batch of rows on Subscriptions, and 5.7% and 10.9% lower on a playlist page. `npm run lint`
  now rejects a selector that ends in a bare `:is()` or `:where()`.
- **v1.2.43** (4 December 2026; released as `v1.2.70`) — On a playlist page, the Add panel
  keeps keyboard focus when it is redrawn while open (the topics changed in another tab or on
  another device, or an add failed): focus stays on the same topic's row, or on the nearest row if
  that topic is gone. Until now focus dropped to the page.
- **v1.2.42** (4 December 2026; released as `v1.2.70`) — On a right-to-left YouTube
  (Arabic, Hebrew, Persian, Urdu), LearnTube's own English labels read left to right in the Library,
  the course view, the focus strip, the speed control, the Subscriptions header and the inbox menu:
  "3 of 10 lectures" no longer shows as "of 10 lectures 3", and arrows sit on the correct side
  ("Next lecture →"). Topic, playlist and lecture names written in a right-to-left script keep their
  own order and punctuation.
- **v1.2.41** (4 December 2026; released as `v1.2.70`) — The inbox row's ··· menu works
  from the keyboard: opening it with Enter or Space moves focus to its first item, the arrow keys,
  Home and End move between items, Escape closes it and returns focus to ···, and it also closes
  when focus leaves it or on a click anywhere outside it. Screen readers now hear each creator's
  rating and whether the menu is open. On a playlist page, adding to a topic with the keyboard
  returns focus to the Add button. The Subscriptions page also does about a fifth less LearnTube
  script work on load, because the star refresh now skips rows whose rating has not changed.
- **v1.2.40** (4 December 2026; released as `v1.2.70`) — Subscriptions no longer does about
  five times the style work each time more rows load. v1.2.32's rules that show a row's stars and
  ··· to keyboard users made the browser restyle far more than the new rows on every append (about
  47 ms per 50 rows instead of 9 ms); they are rewritten so that cost is gone. Keyboard behaviour is
  the same, and a rated creator's filled stars no longer dim while their row has keyboard focus.
- **v1.2.39** (4 December 2026; released as `v1.2.70`) — Two writes to the same local list
  no longer overwrite each other. A manual tick, a playlist's freshly loaded lectures, a read mark
  or an archived row could be lost when two writes overlapped, in one tab or across tabs. The
  progress, read and archived maps are now each changed under a lock shared by every YouTube tab,
  starting from a fresh read; the pruning of deleted playlists' progress does the same instead of
  writing the tab's cached copy.
- **v1.2.38** (4 December 2026; released as `v1.2.70`) — A "‹ Back to topic" click that the
  page swallows no longer arms the open-course hint, so Home no longer opens a course the user never
  went back to; and a double-click or double Enter on Add creates one topic, in the playlist page's
  panel and in the Library's + New topic box.
- **v1.2.37** (4 December 2026; released as `v1.2.70`) — The focus ring shared by the
  Library, the course view and the focus strip is now clearly visible: a solid green ring with a
  gap, instead of a pale halo.
- **v1.2.36** (4 December 2026; released as `v1.2.70`) — Un-ticking a lecture you have not
  watched hands it back to automatic tracking instead of marking it "not done" for good, and a
  temporary server error while loading a playlist's lectures is retried on the next page load
  instead of being skipped for 7 days.
- **v1.2.35** (4 December 2026; released as `v1.2.70`) — Popup: the Blocked list keeps
  keyboard focus when a synced change arrives and moves it to the next row after an unblock, and
  channels with non-Latin handles are listed by their readable name instead of a percent-encoded
  key.
- **v1.2.34** (4 December 2026; released as `v1.2.70`) — Switching the speed feature (or
  LearnTube) off on a page that is not a video now also forgets the chosen speed, so it no longer
  comes back on the next video or when the feature is switched on again.
- **v1.2.33** (4 December 2026; released as `v1.2.70`) — The Library works from the
  keyboard: each topic card and the + New topic tile is a tab stop that opens with Enter or Space,
  Escape closes a card's ··· menu, and keyboard focus stays on the same control when the Library
  re-renders. Enter or Escape pressed to finish an input-method conversion no longer submits or
  closes the New topic box.
- **v1.2.32** (4 December 2026; released as `v1.2.70`) — Keyboard focus is visible on
  the inbox stars, the row ··· button and its menu items, ★ VIP, Peek's List/Grid switch and the
  speed control. A row's stars and ··· appear while keyboard focus is in the row, and an opened
  row is shown at full strength while it has keyboard focus.
- **v1.2.31** (4 December 2026; released as `v1.2.70`) — Subscriptions inbox: an opened
  row is dimmed once (55%) instead of twice (30%), and a row's ··· menu is opaque and clickable
  when the rows around it are dimmed.
- **v1.2.30** (4 December 2026; released as `v1.2.70`) — popup accessibility: a visible
  keyboard focus ring on the ten switches and the ✕ unblock buttons, an accessible name on every
  switch and on the Speed step menu, and a lighter empty-Blocked hint that passes contrast.
- **v1.2.29** (4 December 2026; released as `v1.2.70`) — removes every comment from the
  code (the scripts, the stylesheet, the popup, the lint configs and the dev scripts), with no
  behaviour change; lint now fails on any new comment.
- **v1.2.13 – v1.2.28** (7–10 October 2026; pushed and tagged `v1.2.28` on 11 October 2026; live in
  the Chrome Web Store):
  - **1.2.13** — the popup drops its intro line and the long speed-keys explainer.
  - **1.2.14** — course progress reads YouTube's current playlist page again (it had silently stopped),
    every row of a very long list included, and never mixes in another playlist's videos; records
    damaged by older versions heal on a playlist page that shows the complete list.
  - **1.2.15** — watch page: no more left-shifted player beside a blank strip, and chapters, the
    transcript, the description, Ask and live chat open beside the player again.
  - **1.2.16** — the speed control never speeds up an ad ("Speed returns after the ad"), and it now
    lands on the video, not on a hidden channel trailer.
  - **1.2.17** — Subscriptions: rows that load as you scroll get stars, **···** and read-dimming;
    collab videos lose their dead star; pages you've left cost nothing.
  - **1.2.18** — **＋ Add to LearnTube** gets its own line under the playlist header; its panel floats
    over the page and never slides the header sideways.
  - **1.2.19** — the Library keeps what you're typing (and an open **···** menu) while progress
    updates; playlists you don't track are never recorded.
  - **1.2.20** — a link to a Short opens that video in the normal player instead of Home.
  - **1.2.21** — LearnTube's own links (Continue, Resume, lecture rows, Back / Previous / Next /
    Up next) switch pages in-app, as fast as YouTube's own Next; new `spa-nav.js`, Chrome 111+.
  - **1.2.22** — synced data split into separate items (`settings`, `topics`, `stars`, `blocked`), so
    a big Library can't fill storage and break every save; devices on older versions keep their
    data; a refused save now says so.
  - **1.2.23** — Peek Grid is always three across on a wide window; YouTube's blurred band no longer
    hides the top of the Library.
  - **1.2.24** — tabs left open through an update or a disable no longer lose changes silently; they
    say "reload this tab" instead.
  - **1.2.25** — Peek: YouTube's top-of-feed banner ad isn't drawn in List and fits the column in
    Grid, its Sponsored labels intact.
  - **1.2.26** — Shorts and Create hidden in every YouTube language; a steadier focus strip; master
    off leaves nothing behind; the wordmark reads in light-theme theater mode.
  - **1.2.27** — efficiency only: LearnTube settles much faster after each page change and stops
    re-reading storage; behaviour unchanged.
  - **1.2.28** — final-review polish: the player is truly centered, laptop widths included;
    **＋ Add to LearnTube** works in right-to-left YouTube, its "Added ✓" sits beside it, and its
    focus ring and "✓ In your Library" are easy to see; the update notice keeps clear of the player's
    controls while the page is scrolled to the top, reads right in any language, and its Reload is
    easier to read; Back to a topic puts Peek away; two quick Back-to-topic hops no longer leave
    YouTube's own miniplayer switched off; a tab with LearnTube off stays untouched when another tab
    switches the Peek view.
- **v1.2.0 – v1.2.12** (August–September 2026; tags v1.2.11, v1.2.12) — Block moves into YouTube's
  own **⋮** menu; **＋ Add to LearnTube** on the playlist page; **← Previous lecture**; search left
  fully native (the Shorts switch excepted); no end-screen wall or autoplay after a video ends; the
  speed control and its **[ ]** keys; light-mode inbox fixes; in-feed ads not drawn in the List
  views.
- **[v1.1.0 — The Switchboard](https://github.com/Jenish-Shobhit/learntube/releases/tag/v1.1.0)**
  (7 July 2026, live on the store) — the popup becomes a switchboard: a master switch plus a
  per-surface switch for each hide (Shorts, watch suggestions, comments, end screens & cards, the
  top bar, Home → Library) plus the **Show feed button** and **Start on Subscriptions** switches. Adds **Show feed**
  (Peek) — the real feed on request, as a List or a Grid, remembered but never reordered — and
  **⊘ Block channel**, then living on a custom search/Peek ··· menu (moved into YouTube's own **⋮**
  menu in v1.2), unblockable from the popup's Blocked list.
  Plus monotonic course progress, manual lecture ticks, overflow menus on lazily loaded rows,
  light-mode Peek fixes, and a Continue-first centered Library.
- **[v1.0.0](https://github.com/Jenish-Shobhit/learntube/releases/tag/v1.0.0)** (18 June 2026) —
  first public release: the master switch, Shorts removal and `/shorts/` redirect, the Subscriptions
  inbox, the Learning home, and the distraction-free watch page.
