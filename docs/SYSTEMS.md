# Graphics, animation and environment: twelve systems

**Running** means joined to the live game and seen or measured there. Nothing here has been seen on a real GPU: pictures come from software rendering, so frame rate is still unmeasured.

| # | System | State | Where | Evidence |
|---|---|---|---|---|
| 1 | Pitch from noise | Running | `utils/noise.ts`, `physics/ground.ts`, `stadium/pitch.ts`, `stadium/turfMap.ts` | screenshots; replay e2e counts marks |
| 2 | Feet by ray casting | Running | `animation/grounding.ts` | `tools/sim/feet.ts`; unit test |
| 3 | GPU particles | Running | `rendering/particles.ts`, `rendering/effects.ts` | e2e: thrown by contacts, again in replays |
| 4 | Physically based materials | Running | `characters/materials.ts`, `stadium/stadium.ts`, `stadium/goalView.ts` | screenshots |
| 5 | Normal maps | Running, partial | same | screenshots |
| 6 | Cloth and net | Running | `characters/cloth.ts`, `stadium/flags.ts`, `physics/net.ts` | `tools/sim/net.ts`, `netPush.ts`; unit tests |
| 7 | Instancing | Running | `stadium/crowd.ts`, `pitch.ts`, `stadium.ts` | screenshots; `tools/cost.mjs` |
| 8 | Wet pitch reflections | Running, planar only | `rendering/planarReflection.ts` | screenshots |
| 9 | Volumetric air and clouds | Running | `rendering/air.ts`, sky in `stadium.ts` | screenshots |
| 10 | Thunderstorm | Running, off by default | `rendering/lightning.ts`, `rendering/weather.ts` | unit tests; e2e |
| 11 | Voronoi turf | Running | `rendering/shards.ts` | unit tests; e2e; screenshots |
| 12 | IK and motion | Running, procedural | `animation/`, `gameplay/penalty.ts` | contact sheets; unit tests; `tools/sim/saves.ts` |

## What each does, and what it does not

1. **Pitch.** Simplex and fBm height (millimetres), colour, dry and worn areas; blades stand on it. Wear, scrapes and flattening are drawn into two textures and last the whole shootout. The ball still rolls on a true plane: the relief is smaller than the grass is long, and the pitch is exactly level at the spot.
2. **Feet.** Rays from heel, toe and ankle set foot height and tilt, spring-damped into the pelvis. A foot with weight on it is locked in the world until the weight leaves. Over 12 penalties the planted-foot slide fell from 19.3 to 0.3 mm per second, and the deepest sinking from 50 to 13 mm. The keeper's push-off foot can still show up to 24 mm of air for a moment.
3. **Particles.** Soil, blades, drops and mist in one instanced buffer, moved in the shader with gravity, drag, spin, bounce and fade. Every burst comes from a reported contact. Collision is with the ground plane only.
4. **Materials.** Skin, knit, socks, boots, gloves, ball, painted posts and nylon each have their own response, and get wet in rain. Skin darkens and shines as sweat builds up. No subsurface scattering simulation: skin uses a soft red wrap at the shadow edge.
5. **Relief.** Generated normal maps for ball, shirt, shorts, socks, boots with laces, gloves, skin pores, concrete and seats; grass uses real blades and height instead. Mipmapped, anisotropic, faded with distance. *Not done:* GPU texture compression (textures are drawn at start-up, so there is nothing to compress ahead of time) and separate ambient-occlusion maps for characters (screen-space occlusion on high and ultra instead).
6. **Cloth.** Shirt hem, sleeves and shorts are a small position-based simulation driving the skinned mesh. Corner flags are full cloth. The net has structural, shear and bending constraints, friction and fixed posts and pegs. A 6 m/s chip visibly moves about 330 knots; a 28 m/s shot about 1,000 and bulges 0.9 m. 0 of 80 random shots escaped. Shirts do not collide with arms.
7. **Instancing.** Crowd in eight poses with own timing; reactions spread outward from the ball. Grass in two rings of blades that bend under wind, boots and ball. Seats, rails, stairs and lamps instanced. Spectators are still flat pictures of posed 3D characters.
8. **Wet.** Dry, Damp, Heavy rain. A mirrored picture at reduced size, blurred by roughness and weighted by Fresnel, strong only in puddles. Boots, ball and landings make ripples. *Not done:* screen-space reflections.
9. **Air.** High and ultra march through drifting mist at half resolution; low and medium use light cones. Clouds are layered noise on the sky, not a marched volume.
10. **Storm.** Midpoint-displacement bolts with branches, lit clouds and ground, thunder after distance / 343 s. Never between READY and the end of the ball's flight, at least 8 s apart, two pulses at most. *Reduced flashing* gives one dim swell with no bolt and is on by default where the device asks for reduced motion.
11. **Torn turf.** Two precomputed Voronoi patterns of eight pieces, pooled. Size and force follow how deep and fast the boot was in the ground. Pieces tumble, land and stay. They bounce on the ground, not on each other.
12. **Motion.** Two-bone IK for limbs, FABRIK for the torso's reach, CCD for fingers round the ball, joint limits. Five strikes (laces, low driven, side foot, curl, Panenka), either foot. Saves are named from what the ball actually touched. *Limits:* everything is procedural, with no motion capture, so it reads as good game animation rather than recorded human movement. Fingertip saves are rare (2 in 300 kicks). Chest catches come from shots straight at a standing keeper (8 of 40 aimed there) and seldom otherwise.

## Rules kept
- Weather and effects never reach the simulation. The same kick in dry and storm ends at identical coordinates (`tests/e2e/weather.spec.ts`).
- A save needs a real contact with that body part (`tests/unit/animation.test.ts`).

## Tools
`tools/views.mjs <dir> "<query>" [views]` photographs fixed moments from fixed cameras. `tools/cost.mjs [weather]` reports draw calls, triangles and script time.
