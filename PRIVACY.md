# Privacy Policy — LearnTube

**Last updated: 6 December 2026**

LearnTube is a browser extension that reworks the YouTube interface locally in
your browser. It is built to be private by design.

## Data collection

**LearnTube does not collect any data.** It has no servers, no analytics, no
tracking, and no accounts. Nothing you do is reported to the developer or to
any third party.

## Data sold or shared

**None.** No data is ever sold, shared, or transferred to anyone.

## What the extension stores, and where

LearnTube keeps a small amount of state so your settings and progress persist
between visits. All of it is stored **on your device**, almost all of it using
the browser's standard `chrome.storage` API:

- **`chrome.storage.sync`** — your settings, kept as up to four small items
  (one for each kind you have data in) so one can't crowd out the others:
  - `settings` — the master on/off switch, the per-surface switches, your
    remembered feed-reveal view (List or Grid), and the speed step and speed
    keys;
  - `topics` — the topics/playlists you add to the Learning home with the sort
    you pick for each playlist, and the
    YouTube video ids (only the ids, at most 50 per topic) of any videos you
    save to them;
  - `stars` — your per-creator star ratings;
  - `blocked` — the list of channels you have blocked, each by its @handle,
    its id (`UC…`), or both, with the time you blocked it.

  So that a device still running an older LearnTube (before 1.2.22, when all
  of this lived in `settings`) keeps seeing your Library, `settings` also
  carries a copy of your topics (without saved videos), stars, and blocked
  list in the older format whenever it fits, plus small bookkeeping values
  LearnTube uses to keep that copy in step. (If you are signed in to your
  browser, the browser itself may sync these items across your own devices —
  this is the browser's built-in sync, handled entirely by the browser, never
  by LearnTube or any LearnTube server.)
- **`chrome.storage.local`** — device-local cache: which videos you have opened
  ("read" state), watched-progress for the playlists you track (each one's
  title and lecture list with titles and lengths, how far you've watched each
  lecture, any lecture you tick or un-tick by hand, and the order you drag
  lectures into), the shown name of a channel you block when its video gives no
  @handle, which Subscriptions
  rows you have archived, and, for each video you save to a topic, its title
  and creator's name as they appeared when you saved it (or when LearnTube
  next saw it on this device), the time that record was made, and whether
  you ticked it done. LearnTube deletes that record when the video is no
  longer in any topic (if you delete every topic, when you next add one).
  Playlists you haven't added as a topic are not recorded.
- **The tab's own session storage** — one short-lived note per tab: which
  course to reopen when you click a lecture's **‹ Back to** link. It is used
  once, ignored after a minute, and gone when you close the tab.

This data never leaves the browser. It is sent to no external service and is
used only to render the extension's own UI.

## Network requests

LearnTube loads **no remote code** — it runs only the JavaScript and CSS
bundled inside the extension, never anything downloaded and executed.

It does make one kind of network request of its own, and only for playlists
you have added as topics: LearnTube fetches that playlist's own page directly
from `youtube.com` (a same-origin request, credentials included, exactly like
your browser already makes when you open the page yourself) to read the
playlist's public title and lecture list right away, instead of waiting for you
to open it. This happens when you add the playlist, and — for a topic that
still has no lecture data — in the background on a later visit, at most a few
per page load. No new host is contacted, nothing is sent anywhere off the
YouTube domain you're already on, and the result is parsed and written into
your local watched-progress cache, never reported anywhere. (The one thing
from it that can reach your synced data: a topic you created without a name
takes the playlist's title as its name.)

A second small script, `spa-nav.js`, runs inside the YouTube page itself,
because only there can it use YouTube's own in-app navigation. When you click
one of LearnTube's own links (Continue, a lecture, Next, and so on), it hands
that address to YouTube the same way YouTube's own links do, so the page
changes without a full reload. On a lecture's **‹ Back to** link only, so the
lecture doesn't keep playing in a miniplayer over the course, it also sets
YouTube's own in-page flag `web_watch_disable_playlist_auto_miniplayer` for
the length of that one page change (then puts it back exactly as it was), and
if a miniplayer opens anyway it clicks that miniplayer's own Close button.
The flag is a setting inside the page you already have open, and the click is
the same one you could make yourself. The script stores nothing and sends
nothing; the requests that follow are the ones YouTube makes for any of its own
links.

The same script answers one more question, for blocking, and only when
LearnTube asks it: which channel a video row belongs to. Most rows in the
watch-page sidebar show the channel's name as plain text with no link, so the
row itself does not say. LearnTube asks only when you have blocked at least
one channel (and then only about rows whose own links don't already tell,
plus, for each channel you blocked under one name only, up to three rows in a
tab that link it, to learn its other name), or when you open a video's **⋮**
menu. For each row it asks about, the script
reads YouTube's own data for that row inside the page: the video's id, to make
sure the row still shows the video LearnTube asked about, and the channel's id
(`UC…`) and @handle from the row's channel picture (if YouTube has moved
those, it looks through that row's details, at most ten levels deep, for the
first link to a channel). It writes the names it finds onto the row;
LearnTube reads them, removes them at once, and compares them with your
blocked list on your device. The script never runs on its own and watches
nothing; it stores nothing and sends nothing. LearnTube keeps the answer only
in memory, for as long as the page keeps that row. If you block the channel
from that row, it saves both the @handle and the id in your blocked list. If
it does not know both, or the row links an older /c/ or /user/ address, it
saves just the name the row links (or, for a row with no link, the one it
learned). If the answer names a channel you have already
blocked under one of its names, LearnTube adds the other name to that block,
so it is matched on every page.

All other network activity on the page is YouTube's own — exactly as it would
be without the extension installed.

## Permissions

- **`storage`** — to save the settings and cache described above, on your
  device.
- **Host access to `https://www.youtube.com/*`** — so the extension's content
  scripts can restyle YouTube pages. The extension runs on YouTube and nowhere
  else.

## Removing your data

Uninstalling the extension removes its locally stored data. You can also turn
everything off at any time with the master switch in the extension popup, which
restores plain YouTube without uninstalling.

## Contact

- Chrome Web Store listing: <https://chromewebstore.google.com/detail/jejlhdamaodimmhcomnihmepididhbde>
- Source & issues: <https://github.com/Jenish-Shobhit/learntube>

Questions about this policy can be raised as an issue on the project's public
repository.
