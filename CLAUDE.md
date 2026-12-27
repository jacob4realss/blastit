# Eleven Metres: permanent requirements

Penalties only. No open world, full matches, career mode or unrelated systems.

## Rules that must not be broken
- Outcomes come from physics. Never decide a goal or save in advance, never move the ball by script after launch, never pull an off-target aim back on target.
- The goalkeeper AI receives only `KeeperView` (visible bodies and ball, own memory). Never aim, power, inputs or the shot's target. `tests/unit/penalty.test.ts` guards this.
- A committed dive is irreversible. No guaranteed saves.
- Input at or after contact never affects the ball.
- Shot timing has two modes, `ring` (default) and `classic`; they never apply to the same kick. The ring is captured once, at the timestamp of the first press, sets precision only, and is not touched afterwards. Power comes only from the hold.
- The ring belongs to the taker: keep it out of `KeeperView` and hide it when the person is in goal.
- Simulation: fixed 120 Hz, SI units, seeded `Rng` only (no `Math.random`, no clock). Same options and inputs give the same match.
- `gameplay/`, `goalkeeper/`, `physics/`, `animation/` never import from `rendering/`, `stadium/`, `audio/`, `ui/`, `cameras/`. Visuals read state and never change it.
- Weather and effects follow the simulation's `ground`, `contact` and `strike` events and never feed back into it. No lightning between READY and the end of the flight.
- No canvas `filter`: slow, and absent in Safari.
- Tunables live in `src/core/config.ts`.
- Original or licensed material only: fictional teams, players and sponsors; no FIFA or club assets. Record each asset in `docs/ASSETS.md`. The MakeHuman shoe texture carries a real logo; do not use it.
- Reference projects are for study. basicfootball is all rights reserved; soccer.io and BlastIt ship no licence file.
- Never claim something works without running it. Mark placeholders as placeholders.
- Leave `legacy/blastit` alone.

## Axes
Goal line z = 0, pitch +z, net -z, spot z = 11, up +y. +x is the shooter's right and the keeper's left. Characters face +z in their own space.

## Layout
`core` config, clock, settings; `physics` world, aero, launch solver, line judge, net; `characters` rig and model; `animation` pose solver, shooter and keeper motion; `gameplay` aim, shot model, penalty and match state machines, rules; `goalkeeper` perception, brain, colliders; `controls`; `cameras`; `rendering`; `stadium`; `audio`; `replay`; `ui`; `multiplayer`; `game.ts` joins them.

## Commands
    npm run typecheck
    npm test                              # unit and simulation tests
    npm run test:e2e                      # Playwright on the production build
    tools/sim/par.sh 60 beginner elite    # goal/save/miss statistics per level
    node tools/sim/run.mjs tools/sim/composure.ts 60 0.33 0.6   # same shot at one ring size (0 green, 1 red) and power
    npm run release                       # single-file game and source zip in release/ (not committed)
    node tools/sim/run.mjs tools/sim/net.ts 40 1     # net containment
    node tools/play.mjs "<query>" out 'js step'      # drive the game, one screenshot per step
    /viewer.html?who=0&strip=kick&t=-0.6:0.4:8       # animation contact sheets

Query options: `debug` (exposes `window.game`), `mode`, `seed`, `timing=classic`, `quality`, `weather=dry|damp|rain|storm`, `nointro`, `noreplay`.

Graphics: `node tools/views.mjs <dir> "<query>" [views]` takes the same pictures every time (compare before and after); `node tools/cost.mjs [weather]` gives draws, triangles and script time; `tools/sim/feet.ts`, `saves.ts`, `netPush.ts` measure feet, saves and the net. Status per system: `docs/SYSTEMS.md`.

## Before finishing a change
Typecheck, unit tests, e2e, look at screenshots of what changed, update DEVELOPMENT.md.
