# Development status

## Working and tested
| Area | State | Checked by |
|---|---|---|
| Ball flight, drag, Magnus, posts, line calls | done | unit tests |
| Net that deforms and holds the ball | done | 160 random shots, none escape |
| Aim, power, shot types, dispersion | done | unit tests; `tools/sim/wide.ts` |
| Timed finish, late press ignored | done | unit tests, emulated-pad e2e |
| Rigged taker: placement, walk back, 5 run-up styles, kick, reactions | done | contact and foot-lock test, contact sheets |
| Rigged keeper: gestures, dives, catch, recovery, body colliders | done | simulation, contact sheets |
| Keeper AI, 5 levels | done | fairness test, batches |
| Shootout rules, early finish, sudden death | done | unit tests, full simulated matches |
| Modes: shootout, taker, goalkeeper, two players, practice | done | two-player: rules and inputs tested, not played by two people |
| Night stadium, crowd, turf, 4 quality presets | done | screenshots |
| Cameras, multi-angle replay with speed and frame step | done | replay test, screenshots |
| Touch controls, upright and sideways phones | done, one player only | e2e with simulated touches, screenshots; no real phone yet |
| Menus, HUD, remapping, controller test, diagnostics | done | e2e |

Last batch (100 kicks each, computer against computer): beginner 78% goals, 14% saved; professional 76%, 17%; elite 72%, 21%; the rest hit the frame or missed. With 100 kicks each figure is good to about 4 points either way.

## Not verified
- **Frame rate.** Built on a machine without a GPU. 60 FPS is a target, not a measurement. Per frame at 720p: low 59 draws / 0.39 M triangles, high 96 / 1.8 M, ultra 96 / 3.2 M. Check with F3.
- **Real DualShock 4**, its vibration and Bluetooth latency. Tests use an emulated pad.
- **Sound by ear.** All audio is synthesised in code and has only been run, not listened to.
- Browsers other than Chromium; real phones, their speed and sound.

## Limitations
- Animation is procedural with IK, not motion capture. Faces do not move. Cloth and hair are rigid.
- Two body models per role, reused across a squad.
- Crowd members are flat images of posed characters.
- AI takers rarely miss the target outright (1% in the last batch; real takers do so more often).
- No commentary or music. No online play: `src/multiplayer/lockstep.ts` is a tested seam only.
- A human goalkeeper's hands adjust to the visible ball after the dive is chosen.

## Next
See [docs/ROADMAP.md](docs/ROADMAP.md).
