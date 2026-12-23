# Benchmarks

How much LearnTube costs, version by version. Lower is better in every row.

Run it yourself: `npm run score -- --write`. It loads each version below, and your working copy, in the
same browsers on the same generated pages, in turns, and rewrites the table and
[benchmarks.json](benchmarks.json) (every single run is in there). It never opens the real YouTube.

<!-- score -->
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
<!-- /counts -->
