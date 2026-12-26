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
| Circle | hold for power, release to run, press again at contact | distract | Space |
| R1 / L1 + Circle | finesse / panenka | | Left Shift / C |
| L2 / R2 | slow / quicken the run-up (R2 also changes taker first) | | Q / E, R |
| Triangle, Square, Cross | Cross confirms | raise arms, point, intimidate | 1 to 4, Enter |
| D-pad up / Options | reticle / pause | | H / Esc |

On a phone: left thumb aims or moves, hold Kick and release, tap it again at contact, swipe on the right to dive.

Everything can be remapped in Settings. F3 opens diagnostics.

The earlier BlastIt game is kept, unmodified, in `legacy/blastit` (`npm run legacy`).
See [DEVELOPMENT.md](DEVELOPMENT.md) for status and [CLAUDE.md](CLAUDE.md) for the rules of the codebase.
