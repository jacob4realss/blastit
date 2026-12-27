# Agent notes

[CLAUDE.md](CLAUDE.md) holds the rules, layout and commands for this repository; they apply to every agent. Read it first.

Where the composure ring lives:

- `src/core/config.ts`, `COMPOSURE`: every number (radii, cycle by rating, pace by occasion, colours, error, fade).
- `src/gameplay/composureRing.ts`: phase, colour, single capture, fade. No drawing.
- `src/gameplay/penalty.ts`: activates it at READY, captures on the press, fades it in the run-up, hides it at contact.
- `src/gameplay/shotModel.ts`: turns ring size and power into placement error before launch.
- `src/rendering/composureRingView.ts`: one quad on the grass; reads the ring, never changes it.
- Tests: `tests/unit/composure.test.ts`, `tests/e2e/composure.spec.ts`.
