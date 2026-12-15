# paperpod

A reaction trainer that runs in the browser. Stick a few paper targets on a desk or a wall,
prop up a phone, and the app cues a target, detects the touch with the camera and microphone,
and records the reaction time. Everything stays on the phone; the app makes no network
requests after it loads.

Status: early development. See `docs/brief.md` for scope and milestones.

## Development

```sh
npm ci
npm run dev
```

See `AGENTS.md` for all commands, the source layout and contribution rules.

## Deployment

Every push to `main` runs CI and deploys to GitHub Pages at
https://witgaw.github.io/paperpod/. The build reads its base path from `BASE_PATH` (default
`/`), so the same code can be served from a custom domain.

## Licence

Code: MIT (see `LICENSE`). Third-party components: see `THIRD_PARTY_NOTICES.md`.
