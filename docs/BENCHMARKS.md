# Benchmarks

How much LearnTube costs, version by version. Lower is better in every row.

Run it yourself: `npm run score -- --write`. It loads each version below, and your working copy, in the
same browsers on the same generated pages, in turns, and rewrites the table and
[benchmarks.json](benchmarks.json) (every single run is in there). It never opens the real YouTube.

<!-- score -->
Measured on 2026-12-23: Apple M2, 6 runs of each page, every version in turns, the fastest run of each.

| What | v1.2.28 | v1.2.70 | v1.3.5 | v1.3.6 | v1.2.28 to v1.3.6 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Subscriptions: LearnTube's work on load | 78.9 ms | 26.9 ms | 23.0 ms | 15.0 ms | 5.3× less |
| Lecture page: LearnTube's work on load | 20.4 ms | 15.6 ms | 14.6 ms | 11.1 ms | 1.8× less |
| Playlist page: LearnTube's work on load | 39.4 ms | 47.8 ms | 16.4 ms | 8.4 ms | 4.7× less |
| Home: LearnTube's work on load | 16.1 ms | 8.4 ms | 8.3 ms | 6.9 ms | 2.4× less |
| Home with the feed shown: LearnTube's work on load | 12.2 ms | 6.7 ms | 9.9 ms | 7.1 ms | 1.7× less |
| Subscriptions: work for 50 more rows | 4.8 ms | 3.5 ms | 1.6 ms | 0.3 ms | 15.3× less |
| Playlist page: work for 100 more rows | 5.5 ms | 3.3 ms | 3.1 ms | 2.9 ms | 1.9× less |
| Subscriptions: work when you leave and come back | 24.5 ms | 7.9 ms | 3.5 ms | 2.9 ms | 8.4× less |
| Lecture page: work when you leave and come back | 9.0 ms | 7.2 ms | 3.7 ms | 3.2 ms | 2.8× less |
| Playlist page: work when you leave and come back | 38.4 ms | 25.8 ms | 6.0 ms | 4.6 ms | 8.4× less |
| Home: work when you leave and come back | 5.1 ms | 1.7 ms | 0.9 ms | 1.1 ms | 4.7× less |
| Home with the feed shown: work when you leave and come back | 3.7 ms | 1.5 ms | 0.6 ms | 0.8 ms | 4.8× less |
| Subscriptions: function calls while YouTube changes 40 rows | 288,680 | 3,440 | 3,041 | 2,152 | 134.1× less |
| Work while a page sits untouched for 10 s | 0.0 ms | 0.0 ms | 0.0 ms | 0.0 ms | same |
| Memory added to a long Subscriptions page | 1.01 MB | 1.12 MB | 1.09 MB | 0.97 MB | 1.0× less |
| Popup: time to open | 60.9 ms | 60.4 ms | 60.3 ms | 61.0 ms | 1.0× more |
| Size of the code | 567 KB | 374 KB | 415 KB | 420 KB | 1.4× less |
| Zipped package | 194 KB | 99 KB | 111 KB | 112 KB | 1.7× less |
| Script errors during all of this | 0 | 0 | 0 | 0 | same |
<!-- /score -->

**How to read it**

- "Work" is the time LearnTube's own functions were running. A page has 16.7 ms to draw one smooth frame, so
  work under that is hard to notice.
- Each time is the fastest of its runs. Whatever else the computer is doing can only add time, so the
  fastest run is the closest to LearnTube's own cost. Every run is in `benchmarks.json`.
- Compare columns, not days: the same version reads higher on a busier computer, which is why all versions
  are measured in turns in one go.
- The test pages are larger than a usual visit: 300 rows on Subscriptions, 500 lectures in the course.
- About 2 to 4 ms of every load is Chrome reading LearnTube's script, and about two thirds of the popup's
  time is Chrome opening an empty page. Neither gets smaller without removing features.

## Counted steps

`npm run count` counts what LearnTube does instead of timing it. Counts hardly move between runs, so they
show a change that timing hides. `npm run count -- --check` fails if any page's **worst** run is over the
limit in [count-targets.json](../scripts/count-targets.json). A number in brackets is the worst run, where
it differs.

<!-- counts -->
| What | v1.2.28 | v1.2.70 | v1.3.5 | v1.3.6 | v1.2.28 to v1.3.6 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Subscriptions: steps on load | 190,177 | 125,052 | 79,919 | 52,497 | 3.6× less |
| Lecture page: steps on load | 69,922 | 65,783 | 10,780 | 10,219 | 6.8× less |
| Playlist page: steps on load | 63,454 | 66,974 | 10,461 | 9,885 | 6.4× less |
| Home (your Library): steps on load | 64,865 | 57,387 | 11,568 | 4,129 (6,946) | 16× less |
| Home with the feed shown: steps on load | 57,788 | 52,843 | 7,648 | 6,733 | 8.6× less |
| Subscriptions: steps when you leave and come back | 39,904 | 60,015 | 425 | 498 | 80× less |
| Lecture page: steps when you leave and come back | 15,454 | 18,014 | 1,080 | 998 | 15× less |
| Playlist page: steps when you leave and come back | 46,604 | 57,303 | 1,014 | 1,019 | 46× less |
| Home (your Library): steps when you leave and come back | 12,406 | 4,876 | 479 | 450 | 28× less |
| Home with the feed shown: steps when you leave and come back | 10,220 | 6,539 | 514 | 588 | 17× less |
| Subscriptions: steps for new rows while scrolling | 18,153 | 21,301 | 2,770 | 298 | 61× less |
| Playlist page: steps for new rows while scrolling | 11,943 | 15,279 | 3,338 | 3,337 | 3.6× less |
| Subscriptions: times Chrome tried one of our style rules | 3,121,527 | 1,458,503 | 273,402 | 158,550 | 20× less |
| Playlist page: times Chrome tried one of our style rules | 2,895,245 | 1,239,980 | 181,075 | 115,686 | 25× less |
| Home with the feed shown: times Chrome tried one of our style rules | 943,636 | 370,918 | 63,825 | 41,926 | 23× less |
| Subscriptions: elements added to the page | 2,343 | 2,343 | 998 | 197 | 12× less |
| Playlist page: layouts Chrome was forced to do early | 10 | 10 | 0 | 0 | none left |
| Subscriptions: steps for a scroll, a mouse move and a key | 20 | 40 | 899 | 4,177 | 208.8× more |
<!-- /counts -->

- Subscriptions on load has two outcomes: about 8,500 steps when the test page is complete before LearnTube
  starts, and up to 54,000 when it is still arriving, because LearnTube then looks once at each of about
  40,000 insertions. That is one very small step each, and v1.3.5 reached 80,000 in the same case. YouTube
  builds its rows from script, not from the page's HTML, so this case belongs to the test page.
- Steps while scrolling Subscriptions went up on purpose: controls are made for rows as you come near them
  instead of for the whole feed on load.

## On the real YouTube

Measured by hand, signed out, with v1.3.5.

| What | Before | Now |
| --- | ---: | ---: |
| Time from clicking a video until the screen changes | 200 to 340 ms | 12 to 100 ms |
| Time from dropping a lecture until it is in its new place | 31 to 50 ms | about 5 ms |

## The first table

The numbers this page grew out of, from 7 December 2026. They were taken with an earlier tool on a quieter
computer, so compare them only with each other.

| What | v1.2.28 | v1.2.70 |
| --- | ---: | ---: |
| Subscriptions: work on load | 79.6 ms | 25.9 ms |
| Lecture page: work on load | 30.3 ms | 19.1 ms |
| Playlist page: work on load | 57.8 ms | 49.9 ms |
| Home: work on load | 15.6 ms | 8.6 ms |
| Home with the feed shown: work on load | 12.7 ms | 6.9 ms |
| Subscriptions: function calls while YouTube changes rows | 479,000 | 3,440 |
| Work while a page sits untouched | 0 | 0 |
| Memory added to a long Subscriptions page | 1.12 MB | 1.19 MB |
| Popup: time to open | 61.6 ms | 64.2 ms |
| Size of the code | 567 KB | 374 KB |
| Zipped package | 194 KB | 99 KB |
