# Assets

| Asset | Source | Licence |
|---|---|---|
| `public/assets/characters/*` bodies, skin, hair, eyes, brows | Built by `tools/assets` from the MakeHuman system assets | CC0 |
| `outfield.glb`, `outfield_near.glb`, `keeper.glb`, `keeper_near.glb`, `crop_*.webp`, `skin_masks.webp`: match bodies in four levels of detail, haircuts, skin masks | Built by `tools/assets/build_squad.py` and `build_squad_lods.mjs` (meshoptimizer) from the MakeHuman system assets | CC0; tool MIT |
| `public/assets/motion/clips.glb`: strides, stances and actions | Built by `tools/assets/motion/build_motion.py` from the two sets of recordings below; the recordings are not in the repository | see below |
| CMU Graphics Lab Motion Capture Database, BVH conversion by Bruce Hahne | [una-dinosauria/cmu-mocap](https://github.com/una-dinosauria/cmu-mocap) | "free for use in research and commercial projects worldwide" |
| 100STYLE, by Ian Mason, Sebastian Starke and Taku Komura | [zenodo.org/records/8127870](https://zenodo.org/records/8127870) | CC BY 4.0: credit required |
| Kits, badges, boots, gloves, sponsor boards, ball, turf, net, stadium, crowd, weather, all normal and roughness maps | Drawn or generated in code here | original |
| All sound | Synthesised in `src/audio` | original |
| Archivo typeface | `@fontsource-variable/archivo` | OFL 1.1 |
| three, Rapier | npm | MIT, Apache 2.0 |
| `.claude/skills/threejs-*` | cesartevisual/threejs-skills, read before enabling | MIT |

## Credits that must stay in the game
They are shown under Settings > Credits (`src/ui/screens.ts`).

- 100STYLE dataset by Ian Mason, Sebastian Starke and Taku Komura, CC BY 4.0. Takes were cut, averaged, mirrored and fitted to other bodies.
- The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.

## What recordings do not cover
Neither set has football specialities. These are posed by code on top of recorded strides: dribbling touches, all kicks, tackles and slides, headers, falls, throw-ins, every goalkeeper action. The sprint is the recorded run, extended. To replace one, add its take to `ACTIONS` or `GAITS` in `build_motion.py` (BVH, any skeleton with the usual joint names), run it, and name the clip in `src/animation/outfieldMotion.ts`.

Teams, players and sponsors are invented.
