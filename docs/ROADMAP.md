# Roadmap

The shootout, the eleven-a-side match and its gameplay and visual overhaul are built. What is left needs hardware, people or assets this project does not have.

1. **Hardware pass.** Measure FPS on a real GPU, then set the default preset. Test a real DualShock 4 and tune dead zones and rumble. Listen to and mix the audio.
2. **Balance.** Widen the gap between keeper levels; let AI takers miss more; run at least 1,000 kicks per level.
3. **Football motion capture.** Strides are recorded; kicks, dribbling touches, tackles, slides, headers, falls, throw-ins, sprinting and all goalkeeping are not.
4. **Characters.** Scanned heads, facial expression, strand or card hair, shirts that collide with arms, the match bodies in the shootout too.
5. **Sound.** Recorded crowd, whistle and strikes with cleared licences.
6. **Online.** Server and matchmaking over the existing lockstep seam.

## Tools and assets that would help
- Mocap clips with a commercial licence, as BVH: sprint, dribbling touches, instep and side-foot strikes, headers, block and slide tackles, falls, throw-in, keeper set, dives low and high each side, claims and recoveries. `tools/assets/motion/build_motion.py` turns takes into the game's clips.
- A GPU machine for profiling, and a DualShock 4.
- Blender for hand-corrected skin weights and kits. Characters are currently built by script (`npm run assets:characters`).
