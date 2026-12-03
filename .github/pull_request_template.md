## What changed and why

<!-- What a user would notice, and what was wrong or missing before. -->

## How it was tested

<!-- Which pages and flows you walked, in which YouTube theme and layout. -->

- [ ] Reloaded the unpacked extension and hard-reloaded every open YouTube tab
- [ ] Walked the flows this touches, with the master switch on and off
- [ ] `npm test` passes

## Release checklist (UPDATE.md)

- [ ] `manifest.json` version is bumped if shipped files changed
- [ ] Any new shipped file is named in `manifest.json` (or `popup.html`) and in the `zip` command in UPDATE.md
- [ ] README.md and PRIVACY.md still match the behaviour, permissions and network requests
