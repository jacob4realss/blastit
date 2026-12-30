#!/usr/bin/env python3
"""
Turns recorded human movement into the game's clip library: public/assets/motion/clips.glb.

Sources, both downloaded separately and never committed:
  CMU   Carnegie Mellon University Graphics Lab Motion Capture Database (free for all uses), as BVH.
  100STYLE  Mason, Starke and Komura, CC BY 4.0, https://zenodo.org/records/8127870.
Set MOCAP_CMU and MOCAP_100STYLE to their folders. Run: python3 tools/assets/motion/build_motion.py

A gait is the average of many strides cut from heel strike to heel strike, mirrored so that both legs count,
with each foot split into its time on the ground and its path through the air. An action is one take cut to
length, with the path of the body kept separately. src/animation/clips.ts reads the file.
"""
import json
import os
import struct
import sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from take import SIDES, Take, smooth

CMU = os.environ.get('MOCAP_CMU', '/home/user/una-dinosauria/cmu-mocap/data')
STYLE = os.environ.get('MOCAP_100STYLE', '/home/user/assets-src/mocap/100style')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../public/assets/motion')
PHASES, STANCE, SWING = 32, 8, 16
TRUNK = ['pelvis', 'pelvisR', 'spine', 'head', 'handL', 'elbowL', 'handR', 'elbowR']

# name: takes, what counts as a stride of this gait, and corrections. `sym` averages left and right.
F = lambda lo, hi, **k: dict(v=(lo, hi), dir=(-14, 14), turn=8, dv=0.45, **k)
GAITS = {
    'walk': dict(takes=['35_01', '35_02', '35_03', '35_04', '35_05', '35_07', '35_08', '16_31', '16_32', '16_47', '16_58', '08_01', '07_01'], pick=F(1.15, 1.55), sym=True),
    'stride': dict(takes=['132_17', '132_18', '132_19', '132_20', '132_21', '132_22', '07_12', '08_04', '08_11', '07_11'], pick=F(1.65, 2.6), sym=True),
    'jog': dict(takes=['35_17', '35_18', '35_19', '35_20', '35_21', '35_22', '35_23', '35_24', '35_25', '35_26', '16_35', '16_36', '16_45', '104_01', '104_04'], pick=F(2.5, 3.65, ), sym=True),
    'run': dict(takes=['78_12', '78_06', '78_08', '104_48', '127_06', '127_03', '127_07', '127_08', '16_55', '35_22', '09_01', '09_05', '128_03', '128_05'], pick=dict(v=(3.7, 4.8), dir=(-12, 12), turn=12, dv=1.7), sym=True),
    'back': dict(takes=['06_07', '06_06', '09_12', 'Neutral_BW', '136_25', '136_26'], pick=dict(v=(0.75, 1.4), dir=(155, 205), turn=25, dv=0.4), sym=True),
    'backrun': dict(takes=['75_15', 'Neutral_BR', '06_13'], pick=dict(v=(1.0, 2.4), dir=(160, 200), turn=16, dv=0.9), sym=True),
    'shuffle': dict(takes=['78_29', '78_30', '78_28', '78_27', '78_26'], pick=dict(v=(1.6, 3.1), dir=(62, 112), turn=26, dv=1.3), side=True),
    'sidestep': dict(takes=['Neutral_SW', 'Neutral_SR', '06_09'], pick=dict(v=(0.6, 1.4), dir=(66, 104), turn=30, dv=0.4), side=True),
    'curve': dict(takes=['77_12', '77_13'], pick=dict(v=(3.3, 4.5), dir=(-14, 14), turn=(38, 68), dv=1.8), side=True),
    'brake': dict(takes=['127_17', '127_18', '16_08', '77_11', '77_13', '75_05', '75_04', '16_57'], pick=dict(v=(1.2, 3.1), dir=(-14, 14), turn=16, dv=(-4.0, -1.7)), sym=True),
    'drive': dict(takes=['77_10', '77_13', '127_04', '16_55', '16_56', '77_12', '104_53', '104_54'], pick=dict(v=(2.0, 3.7), dir=(-14, 14), turn=18, dv=(1.7, 4.0)), sym=True),
    'tired': dict(takes=['Depressed_FW'], pick=F(0.6, 1.4), sym=True),
    'proud': dict(takes=['Proud_FW', '132_42', '132_43'], pick=F(0.7, 1.8), sym=True),
    'plane': dict(takes=['Aeroplane_FR'], pick=dict(v=(1.0, 3), dir=(-25, 25), turn=30, dv=0.5), sym=True),
    'armsUp': dict(takes=['ArmsAboveHead_FR'], pick=dict(v=(1.0, 3), dir=(-25, 25), turn=30, dv=0.5), sym=True),
    'joy': dict(takes=['Elated_FR'], pick=dict(v=(1.0, 3), dir=(-25, 25), turn=30, dv=0.5), sym=True),
    'chest': dict(takes=['BeatChest_FR'], pick=dict(v=(0.8, 3), dir=(-25, 25), turn=30, dv=0.5), sym=False),
}
# Standing about: take, first and last second, and stance correction.
STANCES = {
    'relaxed': dict(take='Neutral_ID', at=(12.0, 20.0)),
    'ready': dict(take='BentKnees_ID', at=(10.0, 17.0)),
    'toes': dict(take='OnToesCrouched_ID', at=(9.0, 14.0)),
    'hips': dict(take='Akimbo_ID', at=(8.5, 16.5)),
    'weary': dict(take='Depressed_ID', at=(9.0, 17.0)),
    'bent': dict(take='BentForward_ID', at=(8.0, 14.0)),
    'wide': dict(take='LegsApart_ID', at=(8.0, 14.0)),
    'joyful': dict(take='Elated_ID', at=(8.0, 13.0)),
    'armsUp': dict(take='ArmsAboveHead_ID', at=(8.0, 13.0)),
}
# One-off actions: take, first and last second, the moment that matters, and whose right foot it is.
ACTIONS = {
    'kick': dict(take='74_06', at=(0.75, 2.05), key='toe'),
    'kickDrive': dict(take='74_04', at=(0.72, 2.0), key='toe'),
    'kickPlaced': dict(take='74_03', at=(1.1, 2.4), key='toe'),
    'kickRun': dict(take='11_01', at=(2.72, 4.0), key='toe'),
    'jump': dict(take='13_39', at=(1.05, 2.45), key='top'),
    'fallBack': dict(take='90_18', at=(0.42, 1.75), key=0.6),
    'riseFront': dict(take='77_16', at=(2.15, 4.4), key=1.0),
    'riseBack': dict(take='77_18', at=(1.75, 5.1), key=1.4),
    'diveRoll': dict(take='127_23', at=(0.0, 2.2), key=0.7),
    'spinLeft': dict(take='78_13', at=(0.0, 1.45), key=0.5),
    'spinRight': dict(take='78_17', at=(0.0, 1.45), key=0.5),
    'feintLeft': dict(take='78_20', at=(0.3, 1.7), key=0.6),
    'feintRight': dict(take='78_21', at=(0.3, 1.7), key=0.6),
}


def path_of(name):
    p = f'{CMU}/{int(name.split("_")[0]):03d}/{name}.bvh' if name[0].isdigit() else f'{STYLE}/{name}.bvh'
    if not os.path.exists(p):
        raise SystemExit(f'missing take {p}')
    return p


takes = {}
def take(name, fps=60):
    if (name, fps) not in takes:
        takes[name, fps] = Take(path_of(name), fps)
    return takes[name, fps]


def at(v, t):
    """Sample rows of v at fractional indices t."""
    i = np.clip(np.floor(t).astype(int), 0, len(v) - 2)
    f = (t - i)[:, None]
    return v[i] * (1 - f) + v[i + 1] * f


def within(x, r):
    return (abs(x) <= r) if np.isscalar(r) else (r[0] <= x <= r[1])


def strides(t, pick, sym=False):
    """Cuts a take from left strike to left strike, keeping the strides that match."""
    out = []
    L = t.strikes['L']
    for a, b in zip(L[:-1], L[1:]):
        T = (b - a) / t.fps
        if not 0.33 < T < 1.7:
            continue
        d = t.hip[b] - t.hip[a]
        v = np.hypot(d[0], d[2]) / T
        rel = np.degrees(np.arctan2(d[0], d[2]) - t.face[a:b].mean())
        rel = (rel + 90) % 360 - 90 if pick['dir'][1] > 150 else (rel + 180) % 360 - 180
        turn = np.degrees(t.face[b] - t.face[a])
        dv = t.speed[b] - t.speed[a]
        if not (within(v, pick['v']) and within(rel, pick['dir']) and within(turn, pick['turn']) and within(dv, pick['dv'])):
            continue
        R = [x for x in t.strikes['R'] if a < x < b]
        if len(R) != 1:
            continue
        r = one(t, a, b, R[0], T, v, np.radians(rel), sym)
        if r:
            out.append(r)
    return out


def one(t, a, b, r, T, v, rel, sym):
    n = b - a
    # The even path under the hips: what the simulation will supply. Sway and surge stay in the clip.
    k = np.arange(t.n)
    w = slice(max(0, a - 3), min(t.n, b + 4))
    s = (k - a) / n
    fit = lambda y, deg: np.polyval(np.polyfit(s[w], y[w], deg), s)
    origin = np.stack([fit(t.hip[:, 0], 2), fit(t.hip[:, 2], 2)], -1)
    yaw = fit(t.face, 1)
    c = t.channels(origin, yaw)
    ph = np.linspace(0, 1, PHASES, endpoint=False)
    g = dict(T=T, v=v / t.leg, dir=rel, turn=yaw[b] - yaw[a], strikeR=(r - a) / n)
    rows = []
    for name in TRUNK:
        x = c[name]
        drift = x[b] - x[a]
        rows.append(at(x, a + ph * n) - np.outer(ph - 0.5, drift))
    g['trunk'] = np.concatenate(rows, 1)
    # When left and right are averaged, only the foot whose whole stride is in the picture is measured.
    for side in ('L',) if sym else SIDES:
        s0 = a if side == 'L' else r
        d = t.down[side]
        off = s0
        while off < t.n - 1 and d[off]:
            off += 1
        again = [x for x in t.strikes[side] if x > s0 + 3]
        if not again or off - s0 < 2 or again[0] - s0 > 1.35 * n or again[0] - s0 < 0.7 * n or again[0] - off < 4:
            return None
        nxt = again[0]
        rot = np.concatenate([c['footR' + side], c['toe' + side]], 1)
        g['duty' + side] = (off - s0) / (nxt - s0)
        g['land' + side] = c['foot' + side][s0][[0, 2]]
        g['stance' + side] = at(rot, np.linspace(s0, off, STANCE))
        # Through the air: how far along the straight line from lift to landing, how far to its side, how high.
        F = t.ankle[side][:, [0, 2]]
        A, B = F[off], F[nxt]
        D = B - A
        L = np.hypot(*D)
        if L < 0.12:
            return None
        q = np.linspace(off, nxt, SWING)
        rel_ = at(F, q) - A
        along = rel_ @ D / L ** 2
        aside = rel_ @ np.array([D[1], -D[0]]) / L / t.leg
        height = at(c['foot' + side], q)[:, 1]
        g['swing' + side] = np.concatenate([along[:, None], aside[:, None], np.maximum(height, 0)[:, None], at(rot, q)], 1)
    return g


def average(cycles):
    # Leave out the odd ones: furthest from the mean pose.
    X = np.stack([np.concatenate([c['trunk'].ravel(), c['swingL'].ravel()]) for c in cycles])
    if len(X) > 5:
        far = np.linalg.norm(X - np.median(X, 0), axis=1)
        cycles = [c for c, f in zip(cycles, far) if f <= np.percentile(far, 75)]
    return {k: np.mean([c[k] for c in cycles], 0) for k in cycles[0]}, len(cycles)


def gait(name, spec):
    cycles = []
    for n in spec['takes']:
        t = take(n)
        sym = bool(spec.get('sym'))
        cycles += strides(t, spec['pick'], sym)
        if sym or spec.get('side'):
            cycles += strides(t.mirror(), spec['pick'], sym)
    if not cycles:
        raise SystemExit(f'no strides for {name}')
    g, n = average(cycles)
    if spec.get('sym'):
        half = PHASES // 2
        o = np.roll(g['trunk'], -half, 0)
        flip = np.array([-1, 1, 1, 1, -1, -1, 1, -1, -1, 1, -1, -1])
        other = np.concatenate([o[:, :12] * flip, o[:, 18:24], o[:, 12:18]], 1)
        g['trunk'] = (g['trunk'] + other) / 2
        g['strikeR'], g['turn'], g['dir'] = 0.5, 0.0, float(np.round(g['dir'] / np.pi) * np.pi)
        g['dutyR'] = g['dutyL']
        g['landR'] = g['landL'] * [-1, 1]
        g['stanceR'] = g['stanceL'] * [1, -1, -1, 1]
        g['swingR'] = g['swingL'] * [1, -1, 1, 1, -1, -1, 1]
    print(f'{name:9s} {n:3d} strides  {g["v"] * 0.93:.2f} m/s  T {g["T"]:.2f}  duty {g["dutyL"]:.2f}/{g["dutyR"]:.2f}  right strike {g["strikeR"]:.2f}  turn {np.degrees(g["turn"]):.0f}  hips {g["trunk"][:, 1].mean():.2f}')
    return g


def sprint(run):
    """
    Neither library holds a flat-out sprint: the fastest stride found is about 4.8 m/s. This one is worked up from the
    recorded run with the changes sprinters show: a shorter, quicker contact, a higher hip, the heel folding up to
    the seat, a higher knee and arms that drive further from the shoulder.
    """
    g = {k: np.array(v, float) if isinstance(v, np.ndarray) else v for k, v in run.items()}
    g['v'], g['T'] = 8.7 / 0.93, 0.47
    g['dutyL'] = g['dutyR'] = 0.23
    t = g['trunk']
    m = t.mean(0)
    amp = np.ones(24)
    amp[1], amp[4], amp[7] = 0.75, 1.25, 1.3
    amp[[12, 13, 14, 18, 19, 20]] = 1.3
    t = m + (t - m) * amp
    t[:, 1] += 0.035
    t[:, 6] += 0.03
    t[:, [12, 18]] += 0.03
    g['trunk'] = t
    for s in SIDES:
        w = g['swing' + s]
        q = np.linspace(0, 1, SWING)
        w[:, 2] += 0.30 * np.sin(np.pi * np.clip(q * 1.25, 0, 1)) ** 1.5 + 0.10 * np.sin(np.pi * np.clip((q - 0.35) / 0.65, 0, 1)) ** 2
        w[:, 3] += 0.45 * np.sin(np.pi * np.clip(q * 1.4, 0, 1))
        g['stance' + s][0, 0] = 0.05
    return g


def frames(t, a, z, origin, yaw):
    c = t.channels(origin, yaw)
    cols = [c[k] for k in TRUNK]
    for s in SIDES:
        cols += [c['foot' + s], c['footR' + s], c['toe' + s], t.down[s][:, None].astype(float)]
    return np.concatenate(cols, 1)[a:z]


def stance(name, spec):
    t = take(spec['take'], 60)
    a, z = (int(x * t.fps) for x in spec['at'])
    # The still point between the feet.
    mid = (t.ankle['L'][a:z] + t.ankle['R'][a:z]).mean(0) / 2
    yaw = np.full(t.n, t.face[a:z].mean())
    f = frames(t, a, z, np.tile(mid[[0, 2]], (t.n, 1)), yaw)
    f = smooth(f, 3)[::4]
    # Close the loop: the last second runs into the first.
    k = 15
    w = np.linspace(0, 1, k)[:, None]
    f[:k] = f[:k] * w + f[-k:] * (1 - w)
    f = f[:-k]
    moved = np.abs(np.diff(t.ankle['L'][a:z, [0, 2]], axis=0)).sum()
    print(f'{name:9s} {len(f)} frames, feet moved {moved:.2f} m, hips {f[:, 1].mean():.2f}, width {(f[:, 24] - f[:, 32]).mean() * 0.93:.2f}')
    return f, 15.0


def action(name, spec):
    t = take(spec['take'], 60)
    a, z = (int(x * t.fps) for x in spec['at'])
    z = min(z, t.n)
    if spec['key'] == 'toe':
        v = np.linalg.norm(np.gradient(t.toe['R'], axis=0) * t.fps, axis=1)
        key = int(np.argmax(v[a:z])) + a
        # The boot meets the ball a moment before it is at its fastest... close enough to the same frame.
    elif spec['key'] == 'top':
        key = int(np.argmax(t.hip[a:z, 1])) + a
    else:
        key = a + int(spec['key'] * t.fps)
    face = smooth(t.face[:, None], 6)[:, 0]
    # Heading 0 is the way the body goes at the key moment: for a kick, the way the foot is travelling.
    if spec['key'] == 'toe':
        d = t.toe['R'][min(key + 2, t.n - 1)] - t.toe['R'][key - 2]
        head = np.arctan2(d[0], d[2])
    else:
        head = face[key]
    origin = smooth(t.hip[:, [0, 2]], 5)
    f = frames(t, a, z, origin, np.full(t.n, head))
    o = origin - (t.toe['R'][key][[0, 2]] if spec['key'] == 'toe' else origin[key])
    c, s = np.cos(-head), np.sin(-head)
    root = np.stack([c * o[:, 0] + s * o[:, 1], -s * o[:, 0] + c * o[:, 1], face - head], 1)[a:z]
    root[:, :2] /= t.leg
    f = np.concatenate([f, root], 1)
    height = (t.toe['R'][key][1] - t.floor['R']) / t.leg
    print(f'{name:9s} {len(f)} frames at {t.fps:.0f}/s, key {(key - a) / t.fps:.2f} s, toe height {height:.2f}')
    return f, t.fps, (key - a) / t.fps


def main():
    blob, at_ = [], 0
    def put(x, scale=1.0):
        nonlocal at_
        q = np.clip(np.round(np.asarray(x) / scale * 8000), -32768, 32767).astype('<i2').ravel()
        blob.append(q.tobytes())
        at_ += len(q)
        return [at_ - len(q), len(q)]
    head = dict(phases=PHASES, stance=STANCE, swing=SWING, scale=8000, gaits={}, stances={}, actions={})
    built = {n: gait(n, s) for n, s in GAITS.items()}
    built['sprint'] = sprint(built['run'])
    for n, g in built.items():
        r = lambda x: round(float(x), 4)
        head['gaits'][n] = dict(v=r(g['v']), T=r(g['T']), dir=r(g['dir']), turn=r(g['turn']), strikeR=r(g['strikeR']), duty=[r(g['dutyL']), r(g['dutyR'])],
                                land=[[r(x) for x in g['landL']], [r(x) for x in g['landR']]], trunk=put(g['trunk']),
                                stance=[put(g['stanceL']), put(g['stanceR'])], swing=[put(g['swingL']), put(g['swingR'])])
    for n, s in STANCES.items():
        f, fps = stance(n, s)
        head['stances'][n] = dict(fps=fps, frames=len(f), data=put(f))
    for n, s in ACTIONS.items():
        f, fps, key = action(n, s)
        root = f[:, 40:43].copy()
        f = f[:, :40]
        head['actions'][n] = dict(fps=round(fps, 3), frames=len(f), key=round(key, 4), data=put(f), root=put(root, 4.0))
    os.makedirs(OUT, exist_ok=True)
    body = b''.join(blob)
    body += b'\0' * (-len(body) % 4)
    j = json.dumps(dict(asset=dict(version='2.0', generator='build_motion.py', copyright='Motion: CMU Graphics Lab Motion Capture Database; 100STYLE (Mason, Starke, Komura), CC BY 4.0. Retargeted and averaged.', extras=head), buffers=[dict(byteLength=len(body))]), separators=(',', ':')).encode()
    j += b' ' * (-len(j) % 4)
    with open(f'{OUT}/clips.glb', 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(j) + len(body)))
        f.write(struct.pack('<II', len(j), 0x4E4F534A) + j + struct.pack('<II', len(body), 0x004E4942) + body)
    print('clips.glb', (28 + len(j) + len(body)) // 1024, 'KB')


if __name__ == '__main__':
    main()
