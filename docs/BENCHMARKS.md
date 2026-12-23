# Benchmarks

How much LearnTube costs, version by version. Lower is better in every row.

Run it yourself: `npm run score -- --write`. It loads each version below, and your working copy, in the
same browsers on the same generated pages, in turns, and rewrites the table and
[benchmarks.json](benchmarks.json) (every single run is in there). It never opens the real YouTube.

<!-- score -->
Measured on 2026-12-23: Apple M2, 5 runs of each page, every version in turns, the fastest run of each.

| What | v1.2.28 | v1.2.70 | v1.3.5 | v1.3.6 | v1.2.28 to v1.3.6 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Subscriptions: LearnTube's work on load | 89.1 ms | 36.7 ms | 27.4 ms | 19.3 ms | 4.6× less |
| Lecture page: LearnTube's work on load | 21.5 ms | 18.1 ms | 10.8 ms | 10.9 ms | 2.0× less |
| Playlist page: LearnTube's work on load | 54.8 ms | 51.4 ms | 14.6 ms | 11.9 ms | 4.6× less |
| Home: LearnTube's work on load | 17.0 ms | 10.0 ms | 9.8 ms | 8.0 ms | 2.1× less |
| Home with the feed shown: LearnTube's work on load | 16.5 ms | 7.6 ms | 9.2 ms | 7.3 ms | 2.3× less |
| Subscriptions: work for 50 more rows | 5.8 ms | 4.4 ms | 2.3 ms | 0.4 ms | 15.1× less |
| Playlist page: work for 100 more rows | 6.0 ms | 3.4 ms | 3.1 ms | 3.1 ms | 1.9× less |
| Subscriptions: work when you leave and come back | 27.9 ms | 9.8 ms | 4.3 ms | 3.8 ms | 7.4× less |
| Lecture page: work when you leave and come back | 9.8 ms | 8.7 ms | 4.4 ms | 4.1 ms | 2.4× less |
| Playlist page: work when you leave and come back | 39.4 ms | 26.4 ms | 13.4 ms | 5.1 ms | 7.8× less |
| Home: work when you leave and come back | 5.2 ms | 1.6 ms | 1.1 ms | 1.1 ms | 4.6× less |
| Home with the feed shown: work when you leave and come back | 3.9 ms | 2.3 ms | 1.0 ms | 0.9 ms | 4.2× less |
| Subscriptions: function calls while YouTube changes 40 rows | 288,680 | 3,441 | 3,041 | 2,072 | 139.3× less |
| Work while a page sits untouched for 10 s | 0.0 ms | 0.0 ms | 0.0 ms | 0.0 ms | same |
| Memory added to a long Subscriptions page | 1.01 MB | 1.04 MB | 1.03 MB | 0.95 MB | 1.1× less |
| Popup: time to open | 78.4 ms | 80.5 ms | 81.5 ms | 77.1 ms | 1.0× less |
| Size of the code | 567 KB | 374 KB | 415 KB | 419 KB | 1.4× less |
| Zipped package | 194 KB | 99 KB | 111 KB | 112 KB | 1.7× less |
| Script errors during all of this | 0 | 0 | 0 | 0 | same |
<!-- /score -->

**How to read it**

- "Work" is the time a LearnTube function was running, in milliseconds. A page has 16.7 ms to draw one
  smooth frame, so work under that is hard to notice.
- "Extra time YouTube's page needs to lay itself out" is the page's own style and layout time with
  LearnTube, less the same page without it.
- Compare columns, not days. The same version reads higher on a busy computer, which is why all versions
  are measured in turns in one go.
- The test pages are larger than a usual visit: 300 rows on Subscriptions, 500 lectures in the course.

## Counted steps

`npm run count` counts what LearnTube does instead of timing it. Counts hardly move between runs, so they
show a change that timing hides. `npm run count -- --check` fails if any page's **worst** run is over the
limit in [count-targets.json](../scripts/count-targets.json).

<!-- counts -->
| What | v1.2.28 | v1.2.70 | v1.3.5 | v1.3.6 | v1.2.28 to v1.3.6 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Subscriptions: steps on load | 190,177 | 125,052 | 79,919 | 24,738 (42,834) | 7.7× less |
| Lecture page: steps on load | 69,922 | 65,783 | 10,780 | 10,098 (12,359) | 6.9× less |
| Playlist page: steps on load | 63,454 | 66,974 | 10,461 | 11,958 | 5.3× less |
| Home (your Library): steps on load | 64,865 | 57,387 | 11,568 | 6,891 | 9.4× less |
| Home with the feed shown: steps on load | 57,788 | 52,843 | 7,648 | 6,665 | 8.7× less |
| Subscriptions: steps when you leave and come back | 39,904 | 60,015 | 425 | 443 | 90× less |
| Lecture page: steps when you leave and come back | 15,454 | 18,014 | 1,080 | 942 | 16× less |
| Playlist page: steps when you leave and come back | 46,604 | 57,303 | 1,014 | 979 | 48× less |
| Home (your Library): steps when you leave and come back | 12,406 | 4,876 | 479 | 402 | 31× less |
| Home with the feed shown: steps when you leave and come back | 10,220 | 6,539 | 514 | 531 | 19× less |
| Subscriptions: steps for new rows while scrolling | 18,153 | 21,301 | 2,770 | 296 | 61× less |
| Playlist page: steps for new rows while scrolling | 11,943 | 15,279 | 3,338 | 3,337 | 3.6× less |
| Subscriptions: times Chrome tried one of our style rules | 3,121,527 | 1,458,503 | 273,402 | 178,073 | 18× less |
| Playlist page: times Chrome tried one of our style rules | 2,895,245 | 1,239,980 | 181,075 | 120,568 | 24× less |
| Home with the feed shown: times Chrome tried one of our style rules | 943,636 | 370,918 | 63,825 | 45,486 | 21× less |
| Subscriptions: elements added to the page | 2,343 | 2,343 | 998 | 197 | 12× less |
| Playlist page: layouts Chrome was forced to do early | 10 | 10 | 0 | 0 | none left |
| Subscriptions: steps for a scroll, a mouse move and a key | 20 | 40 | 899 | 4,217 | 210.8× more |
<!-- /counts -->
