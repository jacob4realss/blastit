# Eleven Metres

An original 3D penalty-shootout simulator for the browser. Three.js, Rapier, TypeScript, Vite.

    npm install
    npm run dev          # http://localhost:5173
    npm run build && npm run preview

Needs WebGL 2 with hardware acceleration. Controllers: connect by USB or Bluetooth, then press any button.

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
See [DEVELOPMENT.md](DEVELOPMENT.md) for status, [docs/SYSTEMS.md](docs/SYSTEMS.md) for the graphics and animation systems, and [CLAUDE.md](CLAUDE.md) for the rules of the codebase.
