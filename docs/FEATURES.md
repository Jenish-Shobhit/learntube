# LearnTube: the full feature tour

The detailed list of everything LearnTube does. For the short version and the
install steps, see the [README](../README.md).

- **One master switch.** Click the toolbar icon to open the popup; its first
  switch toggles the entire rework on or off. Off means plain, untouched
  YouTube — instantly.
- **A switchboard of nine switches.** Under the master switch, the popup gives
  you a switch per distraction — **Hide Shorts**, **Hide watch suggestions**,
  **Hide comments**, **Hide end screens & cards**, **Simplify the top bar**,
  **Replace Home with your Library**, **Show feed button**, **Start on
  Subscriptions**, and **Speed buttons on videos**. Each hide hands that piece
  of YouTube back to native when you flip it off; **Show feed button**,
  **Start on Subscriptions**, and **Speed buttons on videos** switch off
  LearnTube's own additions instead. The defaults are the classic LearnTube 1.0
  experience plus the feed button and the speed control.
- **Shorts, gone.** Shorts shelves, tiles, the sidebar entry, and a channel's
  Shorts tab are hidden site-wide, whatever language YouTube is set to, and a
  link to a Short opens that video in the normal player (Back won't bounce you
  into a Short). Flip **Hide Shorts** off and Shorts return, except that the
  compact Subscriptions list hides every shelf, so a Shorts shelf stays hidden
  there; single Shorts rows come back.
  A page that holds nothing but Shorts (a search with YouTube's Shorts filter,
  a hashtag's Shorts, a channel's Shorts tab reached by a link) would be blank
  and keep loading Shorts nobody can see. Instead one line says that
  everything there is a Short and Hide Shorts is on, and YouTube stops loading
  more. The line goes as soon as anything else is there to show, when you
  leave the page, or when you turn Hide Shorts or LearnTube off.
- **Subscriptions as an inbox.** Your Subscriptions feed becomes a compact,
  two-line text list (channel name above, title below). Videos you've opened
  dim like read mail, you can star creators, filter to your VIPs, and save a
  video to a learning topic — all without leaving the page, including on rows
  that load as you scroll. Read rows are dimmed on purpose, below the usual
  contrast minimum, and come to full strength on keyboard focus, under the
  pointer and while the row's menu is open. A collab video shared by several
  channels has no one creator to star, so it shows no star (its **···** menu
  still works).
  **★ VIP** shows only creators you've rated 4 or 5 stars. If you haven't
  rated any yet, the page says so instead of going blank. The filter isn't
  remembered: reloading the page, or turning LearnTube off, switches it off
  again. Hidden rows would let YouTube keep loading the feed by itself, so
  once 300 more videos have loaded without you scrolling, loading pauses and
  a line at the end says how many videos were looked through, with **Load
  more**. Scrolling down a list of VIP videos still loads more as usual.
  In a row's **···** menu each topic shows a ✓ when the video is saved there;
  pick a topic to save the video, pick a ticked one to take it out again. A
  short line at the foot of the page confirms "Saved to <topic>" or "Removed
  from <topic>" (with **Undo**), and a saved row keeps a small dot on its
  **···** button. A topic holds up to 50 saved videos; past that LearnTube
  says so and saves nothing. To a screen reader each **···** button and its
  menu name their video ("Actions for <title>", plus "(saved)" on a saved
  row).
  **Archive**, at the foot of the same menu, takes a video out of your inbox
  for good, like archiving a mail: the row disappears and stays hidden, here
  and in your other tabs. The same line at the foot of the page says
  "Archived" with the video's title and an **Undo** button; Undo puts the row
  back where it was, with keyboard focus on its **···** button. The line
  leaves by itself after a few seconds, or when you leave Subscriptions, and
  a newer line replaces it. After that an archived video can't be brought
  back. The list of archived videos is kept on this device only: it isn't
  synced, and it doesn't touch YouTube's own Watch later or history.
  Like the List Peek below, the inbox draws video rows only — an in-feed ad has
  no two-line form, so it isn't drawn there.
- **A Learning home — with Peek.** The recommendation-stuffed home page is
  replaced with your own library: add YouTube playlists as "topics" — paste a
  playlist's link into the Library, or press the **＋ Add to LearnTube**
  button LearnTube adds to the playlist page's own header — and LearnTube
  tracks how far through each one you are, with a quiet "Continue where you
  left off" row (the first partly watched lecture in your Library's order, not
  the one you watched last) and a per-course lecture checklist. Adding a topic
  hydrates it right away with a background fetch of the playlist's own page,
  so the title, lecture count, and order show up immediately; that first
  fetch only reads the playlist's initial batch of
  lectures (typically the first ten to seventeen), so a long course fills in
  the rest — and picks up real watch progress — when you open its playlist
  page (YouTube shows the first hundred lectures; on a longer list, scroll to
  the end once and LearnTube records each row as it loads). Progress is
  otherwise read off YouTube's own resume bars, only for playlists you've
  added, and you can tick (or un-tick) a lecture by hand when the scrape and
  reality disagree. **Organize ▾**, beside each playlist in a course, sets the
  order of its lectures: YouTube's own, **Reversed**, or **By number in title**
  (offered when most titles carry a number, such as "9. …" or "Chapter 9";
  unnumbered videos stay next to their neighbours). For an order of your own,
  drag a lecture by the ⋮⋮ handle that shows on hover, or press Alt+↑ / Alt+↓ on
  it (hold to keep moving); that becomes **My order**, and videos added to the
  playlist later go to its end. The lecture follows the pointer, the others make
  room as you go, and holding it near the top or bottom of the window scrolls the
  list. Escape puts it back. The same menu moves a playlist up or down in the
  course (or drag its handle: the playlists fold to their titles while you do) and
  removes it, with **Undo**. Topic cards in the Library are dragged the same way.
  Continue, Resume, Previous, Next and
  Up next follow the order you chose, and so does autoplay: when a lecture ends,
  the next one in your order plays, and nothing plays after the last. With
  YouTube's order, autoplay is YouTube's own. The chosen sort syncs; the list
  behind **My order** is kept on this device, and another device shows YouTube's
  order in its place until you arrange it there. Videos you save to a topic from the inbox are counted on
  its card ("3 of 12 lectures · 2 saved", or "2 saved videos" for a topic
  without playlists) and listed, newest first, under **Saved videos** in the
  course: tick one done, open it, or **Remove** it (with **Undo**). A video
  saved on another device is listed as "Saved video" until this device sees
  it, on its watch page or in your Subscriptions. Continue, Resume, the
  lecture rows, and a lecture page's Back / Previous / Next / Up next links
  switch pages in-app, as quickly as YouTube's own Next button, instead of
  reloading YouTube. A video you click on any list page shows its place on the
  watch page at once (its thumbnail, when the page has it, and its title) while
  YouTube opens it. This is drawn only while watch suggestions are hidden. Whatever you're typing in the Library — a new topic name,
  a pasted link — stays put while progress updates from another tab.
  Press **Show feed** to reveal, on request, exactly what the algorithm would
  have shown you — underneath your topics, in a calm two-line List or a Grid
  view, three across on a wide window (your choice is remembered). It's
  display-only; peeking never feeds the algorithm. The List view draws video
  rows only — an in-feed ad, or the banner ad YouTube sometimes puts at the
  top of the feed, has no two-line form, so it isn't drawn there; the Grid
  view keeps every ad with YouTube's own Sponsored labels (the top banner ad
  is only fitted to the column), and the native feed with LearnTube off is
  YouTube's own.
- **Block a channel for good.** Open a video's ordinary **⋮** menu — YouTube's
  own, on a home or Peek card, the watch page's sidebar, or a hashtag page —
  and pick **🚫 Block this channel**. That creator's videos then leave
  everywhere recommendations render: both Peek views, the native home feed,
  the watch-page sidebar, grid shelves, and hashtag pages and other browse
  pages. Most sidebar rows show the channel's name with no link, so for those
  LearnTube asks YouTube's own data for the row, inside the page, which channel
  it is (see PRIVACY.md). A channel goes by two names, its @handle and its id
  (`UC…`). LearnTube saves both when the row gives them, so one block works on
  every page, hashtag pages included, and a row is matched by either name. A
  block saved under one name, as all blocks were before, gains the other name
  the first time LearnTube reads a row of that channel that gives both. A row
  that links the blocked name is asked about for this too, at most three times
  in a tab for each such block, and stays hidden whatever the answer; two
  blocks of the same channel become one then. Until that happens, such a block
  still works by the name it has, and a hashtag page, which names a channel
  only by its id and whose rows never give the other name, can still show a
  channel saved only by its @handle. One gap is left on purpose:
  a channel blocked only from a hashtag row is saved by its id alone, so it can
  still show on sidebar playlist and course rows, which link by @handle and
  carry no channel data, until its @handle has been seen once on a row that
  gives both. If a channel changes its @handle, rows that link the new @handle
  show again until you block it once more; blocking it again saves the new
  @handle with its id. Blocks sync across your devices; unblock from the
  popup's Blocked list, which lists each channel once, though a channel blocked
  under each of its names is listed twice until those two blocks become one.
  A channel saved by its id alone is listed by its shown name on the device you
  blocked it on, and by the id on your other devices.
  Blocking is context-aware, so it never hides rows inside a playlist or course, on the watch-page queue, on
  your own Subscriptions feed, or on a channel's own page — those are always
  left alone, and the search results page is left alone too (see below).
- **Fewer distractions everywhere.** Watch-page "up next" suggestions, comments,
  and end-screen cards are removed — on a lecture inside one of your topics, an
  **Up next ▾** pill brings back just the coming lectures' titles on demand,
  and a **← Previous lecture** pill sits alongside it so you can step back
  without leaving the focus strip — and the masthead is reclaimed down to
  [LearnTube wordmark · menu button · search with voice search · account].
  The wordmark also stands in the slide-out menu, and YouTube's holiday
  drawings and animated logos stay hidden behind it.
  Chapters, the transcript, the full description, Ask, and live chat still
  open when you ask for them — beside the player, the
  way YouTube draws them; close the panel and the player centers again. While
  one is open, the side column shows only that panel (the suggestions, the
  playlist panel and the column's ad slots stay hidden, as before). Hiding
  the end wall also cancels the autonav countdown behind it, via the
  player's own per-video Cancel button; if that
  button can't be found by the end of a short retry window, LearnTube falls
  back to switching off YouTube's own Autoplay setting instead — a persisted
  YouTube preference, not a per-video action — so nothing plays itself
  unannounced.
- **A speed control on every watch page.** A **− speed +** pill sits by the
  player — in the focus strip on a course lecture, standalone under the
  player elsewhere — so you can nudge playback without hunting through
  YouTube's own menu. **−** and **+** step by an amount you pick in the
  popup (0.25×, 0.5×, or 1×), across a 0.25×–4× range that reaches beyond
  YouTube's own 2× ceiling; click the readout to snap straight back to 1×.
  Your chosen speed sticks for the session and follows you from video to
  video, but only while you're on a watch page — leave it (back to search
  or the Library) and the playing video, including a miniplayer, returns to
  normal speed until you're back on a watch page. A reload or a new tab
  starts at 1×; switching to another browser tab and back changes nothing. A
  popup switch, **Speed buttons on videos**, hides the control entirely.
  The same two steps are on the keyboard — **[** slower, **]** faster by
  default, both rebindable in the popup (click a key box, press the key you
  want — Esc cancels and Backspace or Delete restores the default, so those
  keys can't themselves be bound, and neither can Tab, Enter, or the function
  keys). The keys
  only work on a watch page, never while you're typing in the search box,
  and go quiet with the switch off. LearnTube never speeds up an ad: while one
  plays, the control dims ("Speed returns after the ad") and neither it nor
  the keys act; your speed comes back the moment the video does.
  (If YouTube itself resets the speed mid-video — rare — press **+** to set
  it again.)
- **Search is left alone.** LearnTube doesn't touch the results page at
  all — no lens, no toolbar, no restyle — so you get YouTube's own search, at
  YouTube's own speed. The one exception is the Shorts switch: when it's on,
  Shorts shelves and Shorts results are hidden there too (turn the switch off
  and search shows them again). If that leaves a search with nothing to show,
  as YouTube's Shorts filter does, the line described under **Shorts, gone**
  appears and loading stops; a search with anything else in it is not
  touched. Blocked channels can still appear there.
- **No silent failures.** If Chrome refuses a change you make — LearnTube's
  synced storage is full, or sync is rate-limiting — one calm line at the foot
  of the page says what wasn't saved (the popup says so inline, and that line
  stays until your next save that works; click the line on the page to dismiss
  it), and whatever you typed into the Library stays in its box. An Archive
  that can't be saved says so the same way, and the row stays. On
  a video it sits at the top instead, clear of the player's controls while the
  page is scrolled to the top. Each kind of synced data
  (switches, topics, stars, blocks) has its own room, so a big Library can't
  crowd out the rest.
  And when LearnTube updates or is turned off, a YouTube tab that was already
  open says "LearnTube was updated or turned off — reload this tab." with a
  **Reload** button, rather than quietly dropping what you do there.

Everything is display-only: LearnTube **never reorders your feed or touches
YouTube's recommendation algorithm.** It only hides, restyles, and adds its own
calm UI on top.
