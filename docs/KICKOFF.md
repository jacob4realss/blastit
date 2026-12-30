# Kick Off: development checklist

**Done** means built, joined to the live game and checked in the way named. Pictures were checked in software rendering, input with emulated devices.

| Area | State | Where | Checked by |
|---|---|---|---|
| Menu: Kick Off, Penalty Shootout, Training, Local Multiplayer, Settings | Done | `ui/screens.ts`, `ui/football.ts` | e2e by pad and keyboard, screenshots |
| Two halves of 90 s, clock ×30, stops when play stops, sides swap, kick-off alternates | Done | `football/clock.ts`, `match.ts` | unit, e2e |
| Match states: one goal, one whistle, one restart | Done | `football/match.ts` | unit |
| 105 × 68 m pitch, two physical goals, flags, benches | Done | `stadium/`, `physics/world.ts` | unit (both goals, posts), screenshots |
| Two fictional squads of 16, attributes, six formations, three substitutions | Done | `football/squads.ts`, `formations.ts` | unit, e2e |
| Movement, first touch, dribbling, skill moves, stamina | Done | `footballer.ts`, `play.ts` | unit, close-up screenshots |
| Passing with three levels of help, shooting by hold and stick, no ring | Done | `play.ts`, `human.ts`, `flight.ts` | unit, `person.ts`, `finishing.ts` |
| Computer teams, six levels | Done | `brain.ts` | whole matches below |
| Goalkeepers that see only the visible ball and bodies | Done | `guard.ts` | unit, `finishing.ts` |
| Tackles, fouls, cards, advantage, offside | Done; offside and corners are rarer than in real matches | `play.ts`, `match.ts` | unit |
| Throw-ins, goal kicks, corners, free kicks | Done | `setup.ts` | unit, e2e, screenshots |
| Penalties in a match, played in the shootout scene | Done | `game.ts` | e2e |
| Draw: end, or go to a shootout. No extra time | Done | `game.ts` | e2e |
| Cameras: Broadcast, Tactical, Dynamic, End to end, Player | Done | `cameras/broadcast.ts` | screenshots |
| Scoreboard, player cards, radar, half-time sheet, statistics, ratings | Done | `ui/matchHud.ts` | unit, e2e, screenshots |
| Celebrations and goal replays from three angles, skippable | Done | `kickoff.ts`, `replay/tape.ts` | e2e, screenshots |
| Two people on one screen; pause when a controller goes | Done with emulated pad and keyboard | `controls/devices.ts` | e2e |
| Touch controls | Done, one player | `ui/touch.ts` | e2e, screenshots |
| Training: free movement, passing, shooting, free kicks, corners, penalties, goalkeeper | Done | `football/setup.ts`, penalty practice | unit for every drill, e2e for free kicks |
| Sound: crowd, kicks, whistle | Runs; not listened to | `audio/` | errors only |
| Diagnostics (F3) | Done | `ui/diagnostics.ts` | screenshot |

## Whole matches, computer against computer

37 matches, all played to the end. Longest spell with a still ball in the 12 professional ones: 5.5 s. Per match, both teams together:

| Level | Matches | Goals | Shots | On target | Passes completed | Tackles | Fouls |
|---|---|---|---|---|---|---|---|
| beginner | 5 | 0.6 | 4.4 | 2.2 | 34 of 54 | 2.8 | 0.2 |
| amateur | 5 | 1.6 | 4.8 | 2.4 | 34 of 50 | 4.0 | 1.0 |
| semi-pro | 5 | 1.4 | 4.8 | 2.6 | 34 of 51 | 5.4 | 0.6 |
| professional | 12 | 1.1 | 4.8 | 2.7 | 30 of 47 | 4.3 | 0.5 |
| world class | 5 | 1.6 | 5.2 | 2.4 | 33 of 49 | 6.0 | 0.8 |
| elite | 5 | 2.6 | 6.4 | 4.6 | 30 of 46 | 5.4 | 0.8 |

Five matches are too few to rank levels by goals.

## A scripted person shooting at the professional keeper, 40 tries each

| From | Hold | Aim | Goals | Saved |
|---|---|---|---|---|
| 9 m | 0.25 s | away from the keeper | 13 | 16 |
| 13 m | 0.4 s | away from the keeper | 24 | 2 |
| 13 m | 0.4 s | centre | 2 | 37 |
| 18 m | 0.5 s | away from the keeper | 23 | 2 |
| 24 m | 0.65 s | away from the keeper | 11 | 12 |
| 13 m | 0.9 s | away from the keeper | 11 | 11 |

The rest missed, hit the frame or were lost.

## Cost of a frame at 1280 × 720, without the GPU

| | Draws | Triangles | Script, median | Script, worst 5% |
|---|---|---|---|---|
| Penalty, low | 123 | 0.47 M | about 2 ms | |
| Match, low | 172 | 0.26 M | 1.5 ms | 2.3 ms |
| Penalty, high | 178 | 2.2 M | about 2 ms | |
| Match, high | 250 | 2.14 M | 1.7 ms | 2.3 ms |

Distant players use lighter bodies. Computer players take 0.06 ms of each movement step. Frame rate on a real GPU has not been measured.

## Known limits
- No physical controller, phone or graphics card was available.
- Animation is procedural, not motion capture; faces do not move. At the closest replay angles this shows.
- Shootout difficulty has no semi-pro level: a semi-pro draw is settled at amateur.
- The claude.ai artifact serves model files as downloads: visitors on a public link would get no players. Share `release/Eleven.html` instead, which holds everything.
- No commentary, music, injuries, extra time or online play.
