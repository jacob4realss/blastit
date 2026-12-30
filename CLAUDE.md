# Eleven: permanent requirements

Two games in one: the penalty shootout and the eleven-a-side Kick Off match (with its training drills). They coexist: match logic lives in `football/`, penalty logic in `gameplay/`, and neither may break the other. No open world, career mode or unrelated systems.

## Rules that must not be broken
- Outcomes come from physics. Never decide a goal or save in advance, never move the ball by script after launch, never pull an off-target aim back on target.
- Kick Off: no composure ring in open play (the mark under a high ball has a fixed size and is display only); two halves of exactly 90 real seconds with a clock 30 times as fast; the clock stops whenever play is stopped, and a half ends only once a pending penalty has been taken. Computer players and goalkeepers never read a person's input, power or aim, obey the same speeds and ball physics, and difficulty changes only their judgement and reaction. `tests/unit/football.test.ts` guards this.
- The goalkeeper AI receives only `KeeperView` (visible bodies and ball, own memory). Never aim, power, inputs or the shot's target. `tests/unit/penalty.test.ts` guards this.
- In a match a person's own goalkeeper takes that person's orders (`Guard.call`, `Guard.led`, set only by `human.ts`); what it knows of the ball stays the visible ball, a reaction time late.
- A committed dive is irreversible, also one steered by hand. No guaranteed saves.
- Input at or after contact never affects the ball.
- Shot timing has two modes, `ring` (default) and `classic`; they never apply to the same kick. The ring is captured once, at the timestamp of the first press, sets precision only, and is not touched afterwards. Power comes only from the hold.
- The ring belongs to the taker: keep it out of `KeeperView` and hide it when the person is in goal.
- Simulation: fixed 120 Hz, SI units, seeded `Rng` only (no `Math.random`, no clock). Same options and inputs give the same match.
- `football/`, `gameplay/`, `goalkeeper/`, `physics/`, `animation/` never import from `rendering/`, `stadium/`, `audio/`, `ui/`, `cameras/`. Visuals read state and never change it.
- Weather and effects follow the simulation's `ground`, `contact` and `strike` events and never feed back into it. No lightning between READY and the end of the flight.
- No canvas `filter`: slow, and absent in Safari.
- Tunables live in `src/core/config.ts` and, for the match, `src/football/config.ts`.
- The credits for 100STYLE (CC BY 4.0) and CMU stay under Settings > Credits. Recordings themselves are not committed.
- Original or licensed material only: fictional teams, players and sponsors; no FIFA or club assets. Record each asset in `docs/ASSETS.md`. The MakeHuman shoe texture carries a real logo; do not use it.
- Reference projects are for study. basicfootball is all rights reserved; soccer.io and BlastIt ship no licence file.
- Never claim something works without running it. Mark placeholders as placeholders.
- Leave `legacy/blastit` alone.

## Axes
Goal line z = 0, pitch +z, net -z, spot z = 11, up +y. +x is the shooter's right and the keeper's left. The far goal line is z = 105 and the touchlines x = ±34; side 0 attacks z = 0 in the first half. Characters face +z in their own space.

## Layout
`core` config, clock, settings; `physics` world, aero, launch solver, line judge, net; `characters` rig and model; `animation` pose solver, shooter and keeper motion; `gameplay` aim, shot model, penalty and match state machines, rules; `goalkeeper` perception, brain, colliders; `controls`; `cameras`; `rendering`; `stadium`; `audio`; `replay`; `ui`; `multiplayer`; `football` the eleven-a-side simulation, headless; `kickoff.ts` joins it to stage, sound, devices and HUD; `game.ts` joins everything.

## Commands
    npm run typecheck
    npm test                              # unit and simulation tests
    npm run test:e2e                      # Playwright on the production build
    tools/sim/par.sh 60 beginner elite    # goal/save/miss statistics per level
    node tools/sim/run.mjs tools/sim/composure.ts 60 0.33 0.6   # same shot at one ring size (0 green, 1 red) and power
    tools/sim/football.sh 12 professional | python3 tools/sim/sum.py    # computer against computer, whole matches
    node tools/sim/run.mjs tools/sim/person.ts play 6                   # a scripted person against the computer
    node tools/sim/run.mjs tools/sim/finishing.ts                       # goals and saves by distance, hold and placement
    node tools/cost_football.mjs low high                               # cost of a match frame without the GPU
    npm run release                       # single-file game and source zip in release/ (not committed)
    node tools/sim/run.mjs tools/sim/net.ts 40 1     # net containment
    node tools/play.mjs "<query>" out 'js step'      # drive the game, one screenshot per step
    node tools/moves.mjs <dir> [names]                                  # film single movements close up as strips; URL= picks another build
    node tools/sim/run.mjs tools/sim/person.ts good 24 amateur          # a decent scripted player against one level
    node tools/sim/run.mjs tools/sim/keeper.ts 100 out                  # one against the goalkeeper, by what the person tells the keeper
    node tools/sim/run.mjs tools/sim/dribble.ts                         # touches, turns and lost balls by pace (slide.ts: boot travel per step)
    /viewer.html?who=0&strip=kick&t=-0.6:0.4:8       # animation contact sheets

Query options: `debug` (exposes `window.game`), `football=cpu|watch|local|free|passing|shooting|freeKicks|corners`, `level`, `mode`, `seed`, `timing=classic`, `quality`, `weather=dry|damp|rain|storm`, `nointro`, `noreplay`.

Graphics: `node tools/views.mjs <dir> "<query>" [views]` takes the same pictures every time (compare before and after); `node tools/cost.mjs [weather]` gives draws, triangles and script time; `tools/sim/feet.ts`, `saves.ts`, `netPush.ts` measure feet, saves and the net. Status per system: `docs/SYSTEMS.md`. Kick Off checklist: `docs/KICKOFF.md`.

## Before finishing a change
Typecheck, unit tests, e2e, look at screenshots of what changed, update DEVELOPMENT.md.
