# Roadmap

Phases 1 to 9 have a working first version. Phase 10 is partly done.

1. **Hardware pass.** Measure FPS on a real GPU, then set the default preset. Test a real DualShock 4 and tune dead zones and rumble. Listen to and mix the audio.
2. **Balance.** Widen the gap between keeper levels; let AI takers miss more; run at least 1,000 kicks per level.
3. **Motion capture.** Replace or layer the procedural run-ups, strikes, dives and celebrations.
4. **Characters.** More bodies and faces, facial expression, strand or card hair, shirts that collide with arms.
5. **Sound.** Recorded crowd, whistle and strikes with cleared licences.
6. **Online.** Server and matchmaking over the existing lockstep seam.

## Tools and assets that would help
- Mocap clips with a commercial licence (approach, plant, instep and side-foot strikes, dives low and high each side, recoveries). CMU's public database was not reachable under this session's permissions.
- A GPU machine for profiling, and a DualShock 4.
- Blender for hand-corrected skin weights and kits. Characters are currently built by script (`npm run assets:characters`).
