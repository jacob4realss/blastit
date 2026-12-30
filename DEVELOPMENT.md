# Development status

## Working and tested
The rows below are the shootout and what both games share. The eleven-a-side match has its own list: [docs/KICKOFF.md](docs/KICKOFF.md).

| Area | State | Checked by |
|---|---|---|
| **Kick Off**: eleven a side, two 90-second halves, training drills | done | unit and browser tests, 92 whole simulated matches, screenshots |
| **Match overhaul**: recorded strides, new bodies, dribbling by touches, contact, off-ball play, keeper sets and close saves, landscape phone layout, new turf, automatic quality | done; football actions are posed by code | film strips against the old build, numbers in [docs/KICKOFF.md](docs/KICKOFF.md) |
| **More control in the match**: passing help by kind, semi by default; receivers obey the stick; goalkeeper on Triangle, or taken over whole; player lock, sent runs | done; tried by scripted players and emulated pad and touch, not by people | unit tests, e2e, `tools/sim/keeper.ts`, `person.ts`, numbers in [docs/KICKOFF.md](docs/KICKOFF.md) |
| Ball flight, drag, Magnus, posts, line calls | done | unit tests |
| Net with shear, bending and friction that holds the ball | done | 80 random shots, none escape; chip against power test |
| Aim, power, shot types, dispersion | done | unit tests; `tools/sim/wide.ts` |
| Composure ring (default): capture at the press, own power bar, pace by rating and occasion | done | unit tests, e2e with keyboard, emulated pad and simulated touch, screenshots |
| Classic Timing (setting): timed finish, late press ignored | done | unit tests, emulated-pad e2e |
| Rigged taker: placement, walk back, 5 run-up styles, kick, reactions | done | contact and foot-lock test, contact sheets |
| Rigged keeper: gestures, dives, catch, recovery, body colliders | done | simulation, contact sheets |
| Keeper AI, 5 levels | done | fairness test, batches |
| Shootout rules, early finish, sudden death | done | unit tests, full simulated matches |
| Modes: shootout, taker, goalkeeper, two players, practice | done | two-player: rules and inputs tested, not played by two people |
| Night stadium, reacting crowd, wearing turf, 4 quality presets and an automatic one | done | screenshots, unit test |
| Feet locked to the ground, torn turf, particles, cloth, weather, storm | done | unit tests, e2e, screenshots; see [docs/SYSTEMS.md](docs/SYSTEMS.md) |
| Cameras, multi-angle replay with speed and frame step | done | replay test, screenshots |
| Touch controls, upright and sideways phones | done, one player only | e2e with simulated touches, screenshots; no real phone yet |
| Menus, HUD, remapping, controller test, diagnostics | done | e2e |

Last batch with the ring (300 kicks each, computer against computer): professional 77% goals, 17% saved; world class 73%, 21%; elite 69%, 25%. Beginner, 90 kicks: 82%, 13%. The rest hit the frame. With 300 kicks each figure is good to about 2.5 points either way.

Same taker, aim (3.1 m wide, 1.7 m high), power 0.6 and seeds, 100 kicks per ring size against the professional keeper:

| Ring | Typical miss (rms) | Goals | Saved | Frame | Missed |
|---|---|---|---|---|---|
| green 0.02 | 0.05 m | 98% | 2% | 0% | 0% |
| yellow 0.33 | 0.19 m | 97% | 3% | 0% | 0% |
| red 1.00 | 0.98 m | 48% | 10% | 20% | 22% |

A placement that far from the keeper forgives yellow; aims nearer the frame do not.

## Not verified
- **Frame rate.** Built on a machine without a GPU. 60 FPS is a target, not a measurement. Penalty frame at 720p, dry: low 166 draws / 0.51 M triangles, medium 186 / 1.48 M, high 223 / 2.24 M, ultra 223 / 3.36 M; rain adds the mirrored picture. Script time here 2 to 3 ms, worst twentieth 7 ms (`tools/cost.mjs`); the same before the match overhaul. Match frames are in [docs/KICKOFF.md](docs/KICKOFF.md). Check with F3.
- **Real DualShock 4**, its vibration and Bluetooth latency, and whether every browser reports the touchpad as button 17. Tests use an emulated pad.
- **Sound by ear.** All audio is synthesised in code and has only been run, not listened to.
- Browsers other than Chromium; real phones, their speed and sound.

## Limitations
- In the shootout animation is procedural with IK. In the match strides and stances are recorded, football actions are not. Faces do not move. Hair is rigid. Shirts do not collide with arms.
- The shootout still uses two body models per role; the match has its own bodies and casts every squad member separately.
- Crowd members are flat images of posed characters.
- AI takers rarely miss the target outright (0% in the last batch; real takers do so more often).
- No commentary or music. No online play: `src/multiplayer/lockstep.ts` is a tested seam only.
- A human goalkeeper's hands adjust to the visible ball after the dive is chosen.

## Next
See [docs/ROADMAP.md](docs/ROADMAP.md).
