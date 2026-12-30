# Kick Off: development checklist

**Done** means built, joined to the live game and checked in the way named. Pictures were checked in software rendering, input with emulated devices.

| Area | State | Where | Checked by |
|---|---|---|---|
| Menu: Kick Off, Penalty Shootout, Training, Local Multiplayer, Settings | Done | `ui/screens.ts`, `ui/football.ts` | e2e by pad and keyboard, screenshots |
| Two halves of 90 s, clock ×30, stops when play stops, sides swap, kick-off alternates. A half never ends during a stoppage that belongs to it: a penalty is taken first | Done | `football/clock.ts`, `match.ts` | unit, e2e |
| Match states: one goal, one whistle, one restart | Done | `football/match.ts` | unit |
| 105 × 68 m pitch, two physical goals, flags, benches | Done | `stadium/`, `physics/world.ts` | unit (both goals, posts), screenshots |
| Two fictional squads of 17, attributes, six formations, three substitutions | Done | `football/squads.ts`, `formations.ts` | unit, e2e |
| Bodies: two families, 34 players with different looks, four levels of detail by height in the picture | Done | `characters/body.ts`, `casting.ts`, `rendering/squad.ts` | film strips, screenshots |
| Movement: recorded strides, boots locked where they land, start, brake, cut, jockey, waiting stances | Done; football actions are posed by code | `animation/outfieldMotion.ts`, `clips.ts` | unit, `tools/moves.mjs`, `sim/slide.ts` |
| Personalities: gait, posture, weaker foot, risk | Done | `football/persona.ts`, `animation/manner.ts` | unit |
| Dribbling by separate touches on real strides, first touch by speed, height and pressure, skill moves, stamina | Done | `footballer.ts`, `play.ts` | unit, `sim/dribble.ts`, `sim/lost.ts` |
| Shoulder contact, shielding, loose balls | Done | `play.ts` | unit |
| Passing help by kind (ground, through, lofted, lob, cross) and shot help: assisted, semi (default for passes), manual. The player a kick is meant for is marked while it is charged | Done | `play.ts`, `human.ts`, `flight.ts`, `HELP` in `config.ts` | unit, `person.ts`, `finishing.ts` |
| Receiving: the stick chooses where along its way the ball is met; with the stick at rest the player goes to it alone; R1 lets it run | Done | `human.ts` | unit, table below |
| Player lock, asking for the ball, runs sent in a direction, call for support | Done | `human.ts`, `brain.ts` | unit |
| Calling the goalkeeper: out, contain, centre of the area, far post, move over | Done | `guard.ts`, `human.ts` | unit, e2e by pad and touch, `sim/keeper.ts` below |
| Being the goalkeeper: walk, dive, quick reaction, punch, grab, camera from behind; throw, hard throw, high and low kick, put down, pick up | Done | `guard.ts`, `human.ts`, `cameras/broadcast.ts` | unit, e2e by pad and touch, screenshots |
| Computer teams, six levels: support, runs, overlaps, one presser, cover, compact block, tactics | Done | `brain.ts`, `space.ts` | unit, whole matches below |
| Goalkeepers that see only the visible ball and bodies: set hop, dive, low dive, arm or leg at close range, claim, narrowing the angle | Done | `guard.ts` | unit, `finishing.ts`, film strips |
| Tackles, fouls, cards, advantage, offside | Done; offside and corners are rarer than in real matches | `play.ts`, `match.ts` | unit |
| Throw-ins, goal kicks, corners, free kicks | Done | `setup.ts` | unit, e2e, screenshots |
| Penalties in a match, played in the shootout scene, the only place with the ring | Done | `game.ts` | e2e |
| Draw: end, or go to a shootout. No extra time | Done | `game.ts` | e2e |
| Cameras: Broadcast, Close, Tactical, End to end, Player. The picture tilts up for a high ball and down for the near touchline; a mark shows where a high ball lands | Done | `cameras/broadcast.ts`, `rendering/squad.ts` | ball out of the picture in at most 0.1% of samples in any of four matches (up to 4.9% before), screenshots |
| Scoreboard, player cards, radar, half-time sheet, statistics, ratings | Done | `ui/matchHud.ts` | unit, e2e, screenshots |
| Celebrations and goal replays from three angles, skippable | Done | `kickoff.ts`, `replay/tape.ts` | e2e, screenshots |
| Two people on one screen; pause when a controller goes | Done with emulated pad and keyboard | `controls/devices.ts` | e2e |
| Landscape only on phones, with a turn-your-phone screen; five buttons that change with what the person is doing | Done, one player | `ui/landscape.ts`, `ui/fieldPad.ts` | e2e, screenshots |
| A finger's tap on any button counts once, also right after a drag, when browsers may send no click | Done | `ui/dom.ts` | e2e |
| Early presses kept 80 to 150 ms (setting) | Done | `football/human.ts` | unit |
| Automatic quality with a pixel budget; steps down between plays | Done; choice not checked on real machines | `rendering/detect.ts`, `pipeline.ts` | unit |
| Training: free movement, passing, shooting, free kicks, corners, penalties, goalkeeper | Done | `football/setup.ts`, penalty practice | unit for every drill, e2e for free kicks |
| Sound: crowd, kicks, whistle | Runs; not listened to | `audio/` | errors only |
| Diagnostics (F3) | Done | `ui/diagnostics.ts` | screenshot |

## Before and after the gameplay and visual overhaul

"Before" is commit `0856c3e`. The same tools ran on both builds.

| | Before | Now |
|---|---|---|
| Sharp reversal with the ball (180°), kept | 0 of 6 | 6 of 6, at walk, jog, run and sprint |
| Furthest the ball gets from the boot: walk, sprint | about 0.75 m at every pace | 0.76 m, 1.51 m |
| Movement of a planted boot during one step | not measured | 1.5 to 3.2 cm (heel to toe) |
| Strides | computed | averaged from recorded people |
| Match body, near and far | keeper about 10,000 and 1,967 triangles | four levels, chosen by height in the picture |
| Match frame, low: draws, triangles | 172, 0.26 M | 135, 0.28 M |
| Match frame, high: draws, triangles | 250, 2.14 M | 192, 1.99 M |
| Script per frame, median (low, high) | 1.5, 1.7 ms | 2.0, 1.9 ms |
| Script per frame, worst 5% | 2.3 ms | 3.4 ms |
| Computer players, per movement step | 0.06 ms | 0.07 to 0.09 ms |
| Penalty shootout, 60 kicks: beginner, elite | 85% and 77% goals | 85% and 77% goals |

Script time went up with the richer movement; the picture got cheaper to draw. Measured at 1280 × 720 without a GPU, so frame rate is still unknown.

`node tools/moves.mjs <dir> [names]` films the same movements close up on any build (`URL=` picks the server).

## Whole matches, computer against computer

Per match, both teams together, all played to the end. Longest spell with a still ball: 9.5 s. Longest with a ball stuck between players: 1.4 s.

| Level | Matches | Goals | Shots | On target | Passes completed | Tackles | Fouls |
|---|---|---|---|---|---|---|---|
| beginner | 12 | 0.8 | 4.4 | 2.2 | 34 of 54 | 2.3 | 0.3 |
| amateur | 12 | 0.8 | 4.1 | 1.9 | 34 of 53 | 2.9 | 0.3 |
| semi-pro | 12 | 0.8 | 4.8 | 2.5 | 29 of 45 | 3.0 | 0.3 |
| professional | 24 | 1.4 | 5.0 | 2.6 | 26 of 40 | 5.9 | 0.4 |
| world class | 24 | 0.7 | 4.8 | 2.2 | 26 of 41 | 6.2 | 0.9 |
| elite | 8 | 1.0 | 4.3 | 2.6 | 27 of 42 | 6.1 | 0.8 |

Goals between equal teams do not rise with the level, because defenders and goalkeepers improve too. The level shows against a person.

## A scripted decent player against each level

`person.ts good`: sees the screen 0.2 s late, runs into space, passes to whoever is free, shoots inside 21 m.

With the present default controls. While a pass is on its way this player keeps the stick pushed at goal, whatever the ball does.

| Level | Matches | Goals for and against | Shots for and against | Old controls |
|---|---|---|---|---|
| beginner | 24 | 18–8 | 39–50 | 16–7 |
| amateur (the default) | 24 | 10–15 | 32–73 | 11–18 |
| semi-pro | 24 | 5–23 | 35–90 | 9–24 |
| professional | 16 | 7–31 | 16–107 | 2–13 |

At professional that habit is punished: with the stick pushed toward the ball instead (`meet`) the same 16 matches end 9–13, and with assisted passes and receivers who run by themselves 4–15.

Weaker teams mark, cover, press and choose worse (`LOOSE` in `football/config.ts`); they run and kick by the same rules. A person who learns to beat a defender should do better than this script. How hard it feels to real people is not known.

## Receiving a pass, amateur level, 24 matches each

The scripted player above, with semi passing. "Runs on" pushes the stick at goal whatever the ball does; "looks" pushes it toward the ball.

| Receiving | Stick | Passes completed |
|---|---|---|
| old controls: assisted, runs by itself | runs on | 83% |
| light help (default) | runs on | 72% |
| light help (default) | looks | 83% |

## Calling the goalkeeper

`tools/sim/keeper.ts 100`: a scripted person runs clear at a professional goalkeeper from 27 m, the nearest defender six metres behind, and shoots from about 12 m past the side where the keeper is not. If the keeper comes, one attacker in four each shoots at once, chips, goes round, or notices too late. The same 100 attacks each time, so a figure is good to about 8 points.

| What the defending person does | Goals |
|---|---|
| nothing | 22% |
| holds Triangle once the ball is within 17 m | 14% |
| holds it only within 10.5 m | 12% |
| holds it from the start | 39% |
| Triangle twice and hold: comes out, stays up | 18% |
| twice quickly: waits in the middle of the area | 49% |
| steers the goalkeeper, dives 0.2 s after the shot, saves assisted | 23% |
| the same with manual saves | 36% |

## A scripted person shooting at the professional keeper, 40 tries each

| From | Hold | Aim | Goals | Saved | Missed, frame, blocked or lost |
|---|---|---|---|---|---|
| 9 m | 0.25 s | away from the keeper | 27 | 2 | 11 |
| 13 m | 0.4 s | away from the keeper | 21 | 2 | 17 |
| 13 m | 0.4 s | centre | 9 | 21 | 10 |
| 18 m | 0.5 s | away from the keeper | 22 | 0 | 18 |
| 24 m | 0.65 s | away from the keeper | 13 | 6 | 21 |
| 13 m | 0.9 s | away from the keeper | 19 | 6 | 15 |

## Known limits
- No physical controller, phone or graphics card was available.
- Running, walking and standing are recorded; kicks, touches, tackles, slides, falls and goalkeeping are posed by code (list in [ASSETS.md](ASSETS.md)). Faces do not move. At the closest replay angles this shows.
- Players share two body families; faces differ by shape, skin, hair and beard, not by scanned heads.
- A shot placed low in the corner from 18 m is rarely saved.
- Shootout difficulty has no semi-pro level: a semi-pro draw is settled at amateur.
- The claude.ai artifact serves model files as downloads: visitors on a public link would get no players. Share `release/Eleven.html` instead, which holds everything.
- No commentary, music, injuries, extra time or online play.
