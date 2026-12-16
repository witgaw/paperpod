# Agent working rules

`docs/brief.md` is the source of truth for scope and decisions. Read it before starting an
issue. When the brief and the code disagree, fix one of them in the same PR and add an entry
to `docs/decisions.md`.

## Commands

Node LTS (see `.nvmrc`) and npm.

| Task | Command |
|---|---|
| Install | `npm ci` |
| Dev server | `npm run dev` |
| Typecheck | `npm run typecheck` |
| Lint and format check | `npm run lint` |
| Format and fix | `npm run format` |
| Unit tests | `npm test` |
| Build | `npm run build` (set `BASE_PATH=/paperpod/` for the Pages layout) |
| Browser tests | `npx playwright install chromium` once, then `npm run build && npm run test:e2e` |
| Everything CI runs | `npm run check` |

Run `npm run format` and `npm run check` before committing. Biome formats code and config
only; Markdown is written by hand.

## Layout

- `src/core/`: pure TypeScript. No DOM, no timers, no `performance.now()`. Inputs are
  timestamped events, outputs are records. All state-machine, zone, fusion and statistics
  logic lives here and is unit tested, including against trace fixtures.
- `src/adapters/`: thin browser wrappers (camera, hand landmarker, microphone worklet, audio
  output, IndexedDB, wake lock, clocks). They emit the event shapes `src/core` consumes.
- `src/ui/`: Preact screens, minimal logic.
- `src/i18n/`: `en.json` and `pl.json`. Every user-visible string goes here; a unit test fails
  if the key sets differ or a string contains an en or em dash.
- `src/adapters/testHooks.ts`: browser tests replace the hand model and inject microphone
  onsets through `window.__paperpodTest` (set with `addInitScript`), because Chromium's fake
  camera shows no hands. `e2e/laptop.spec.ts` plays a whole session this way. Scripted onsets
  replace the real microphone, because the fake one beeps every 500 ms. Unset in normal use.
- `e2e/`: Playwright smoke tests in Chromium with a fake camera and microphone. Import `test`
  from `e2e/fixtures.ts`, never from `@playwright/test` directly: its automatic fixture fails
  any test that makes a request to a host other than the app origin. Fake media timing is not
  reliable, so timing correctness is tested in Vitest against traces, never here.
- `fixtures/`: session traces returned from device tests, each with a one-line description.
  The format is `src/core/trace.ts` (versioned; `parseTrace` validates it). `replayDesk` in
  `src/core/replay.ts` runs a trace back through the core, so a defect report becomes a unit
  test: load the trace, replay it, assert the record the player expected.
- `docs/`: brief, decision log, device test protocol and results.
- `assets/mole.svg`: the mascot, hand-written SVG. `node scripts/render-icons.mjs` renders the
  PNG icons in `public/icons/` from it (with Playwright's Chromium); commit both.
- Offline: the build generates `sw.js` (the service-worker plugin in `vite.config.ts`), which
  precaches every built and public file. Nothing to list by hand; a new file is picked up.

## Rules

- Write for a reader who has only the checkout. No references to chats, plans or previous
  sessions in code, comments, commits, issues or docs. State the rationale in place.
- Small PRs, one logical change each. Conventional-commit subjects without scopes
  (`feat: ...`, `fix: ...`, `docs: ...`). CI green before merge.
- Hyphens only in all text; no en or em dashes.
- No names of real people in committed files. The user is "the player".
- No network requests after the first load. No analytics, no CDNs; self-host every asset.
  The build's Content-Security-Policy (`vite.config.ts`) enforces this; do not loosen it.
- Record every new third-party asset or library shipped to users in `THIRD_PARTY_NOTICES.md`.

## Device testing

Agents cannot run the app on a phone. Each milestone ends with a human checkpoint following
`docs/device-test.md`. Defects come back as issues with a session trace attached. Add the
trace to `fixtures/`, write a failing test that reproduces the defect, then fix it.
