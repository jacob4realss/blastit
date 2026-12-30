# Eleven

An original 3D football game for the browser: a full eleven-a-side match in two 90-second halves, and a penalty-shootout simulator. Three.js, Rapier, TypeScript, Vite.

    npm install
    npm run dev          # http://localhost:5173
    npm run build && npm run preview

Needs WebGL 2 with hardware acceleration. Controllers: connect by USB or Bluetooth, then press any button.

## Kick Off

Player against computer, two players on one screen, or computer against computer. Algiers or Paris, six formations, six levels.

| DualShock 4 | With the ball | Without it | Keyboard one | Keyboard two |
|---|---|---|---|---|
| Left stick | move | move | WASD | arrows |
| Cross | pass | contain | K | num 2 |
| Circle | shoot (hold for power) | tackle | L | num 6 |
| Square | lob, cross | slide | J | num 4 |
| Triangle | through ball | hold: goalkeeper goes for the ball | I | num 8 |
| L1 | send a team-mate running (then right stick: where to), or modify | change player | Q | num 7 |
| R1 | close control, finesse, let a pass run, or modify | second defender presses | E | num 9 |
| L2 | shield, close control | jockey | C | num 0 |
| R2 | sprint | sprint | Left Shift | Right Shift |
| Right stick | skill moves | change player by direction | 1 player: arrows | |
| D-pad | tactics | tactics | 1 to 4 | |
| R3 | lift the ball | hold: goalkeeper covers the far post; with the right stick, moves over | X | num 3 |
| L3 + R3 | stay with one player and ask for the ball | the same | Z + X | num 1 + num 3 |
| Touchpad | | be the goalkeeper | F | num + |
| Share / V | camera | camera | V | V |

**The goalkeeper.** While you defend, hold Triangle and the goalkeeper goes for the ball and down at an attacker's feet. Twice and hold: comes out but stays on both feet. Twice quickly: waits in the middle of the area; once more calls it off. After the touchpad you are the goalkeeper: left stick walks, right stick dives, R1 + right stick is a short quick reaction, Circle punches or sticks out an arm or leg, Square grabs, L1 held finds the place by itself, L1 pressed goes back to a player. With the ball in the hands: Cross throws, R1 + Cross throws hard, Circle or Square kicks it out, R1 with either kicks it low, Triangle puts it down, R1 picks it up again where the laws allow.

**Help with passing.** Assisted finds the team-mate you point at. Semi, the default, uses your direction and your power and rounds them off toward a team-mate. Manual does what you do. Settings > Match > Passing, receiving and goalkeeper sets it separately for ground passes, through balls, lofted through balls, lobs, crosses and shots, and also how much a receiver runs by themself, automatic player changes and goalkeeper saves.

On a phone the match is played with the phone on its side; the game asks you to turn it. Left thumb moves (drag past the rim to sprint), buttons on the right; swipe the picture for skills. When defending, hold Keeper to send the goalkeeper out, or slide it up to be the goalkeeper.

Shooting has no ring: holding sets the power, the stick picks the side. Match controls can be remapped in Settings.

## Penalty Shootout

| | DualShock 4, taker | DualShock 4, goalkeeper | Keyboard, player one |
|---|---|---|---|
| Left stick | aim | move along the line | WASD |
| Right stick | start position | dive | Z / X, or WASD + Space to dive |
| Circle | press when the ring is green, hold for power, release to run | distract | Space |
| R1 / L1 + Circle | finesse / panenka | | Left Shift / C |
| L2 / R2 | slow / quicken the run-up (R2 also changes taker first) | | Q / E, R |
| Triangle, Square, Cross | Cross confirms | raise arms, point, intimidate | 1 to 4, Enter |
| D-pad up / Options | reticle / pause | | H / Esc |

On a phone: left thumb aims or moves, press Kick when the ring is green, hold for power, release; swipe on the right to dive.

### Composure ring

A ring on the grass swells and shrinks around the ball. The instant you press shoot it freezes: small and green is precise, large and red can miss by up to 1.6 m. You get one press per kick. How long you then hold sets only the power, and shots above half power add some error of their own. Calm players have a slower ring; final, must-score and sudden-death kicks speed it up. Green never guarantees a goal.

Settings > Shot timing switches to Classic Timing: hold for power, then press again as the boot meets the ball. Only one of the two ever applies.

### Weather

Settings > Picture > Weather: Dry, Damp, Heavy rain or Thunderstorm. It changes the picture and the sound, never the ball. Lightning appears only in a thunderstorm, never while a kick is being taken, and *Reduced flashing* softens it.

### Single file

    npm run release      # release/Eleven.html (opens without a server) and release/eleven-metres-source.zip

Everything can be remapped in Settings. F3 opens diagnostics.

The earlier BlastIt game is kept, unmodified, in `legacy/blastit` (`npm run legacy`).
Running and standing are built from recorded people (CMU and 100STYLE); credits are in Settings > Credits and [docs/ASSETS.md](docs/ASSETS.md).
See [DEVELOPMENT.md](DEVELOPMENT.md) for status, [docs/SYSTEMS.md](docs/SYSTEMS.md) for the graphics and animation systems, and [CLAUDE.md](CLAUDE.md) for the rules of the codebase.
