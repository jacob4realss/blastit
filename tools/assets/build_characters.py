#!/usr/bin/env python3
"""
Builds the game's skinned characters from CC0 MakeHuman data: morphs a body, fits hair/eyes/boots, cuts and
drapes an original football kit over it, reduces the rig to the bones the game animates, and writes GLB.

Every bone has an identity rest rotation, so a bone's world quaternion *is* its rotation away from rest.
"""
import json
import multiprocessing as mp
import os
import struct
import sys
import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mh import DATA, PACK, Proxy, Rig, apply_target, load_obj

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/assets/characters')
SIDES = ('L', 'R')
FINGERS = [f'finger{f}-{k}' for f in range(1, 6) for k in (1, 2, 3)]

# game bone -> MakeHuman bone providing the joint position. Order is parent-first.
BONES = [('hips', None, 'upperleg'), ('spine', 'hips', 'spine04'), ('spine1', 'spine', 'spine03'), ('chest', 'spine1', 'spine02'),
         ('neck', 'chest', 'neck01'), ('head', 'neck', 'head')]
for s in SIDES:
    BONES += [(f'eye.{s}', 'head', f'eye.{s}'), (f'clavicle.{s}', 'chest', f'clavicle.{s}'), (f'upperarm.{s}', f'clavicle.{s}', f'upperarm01.{s}'),
              (f'forearm.{s}', f'upperarm.{s}', f'lowerarm01.{s}'), (f'twist.{s}', f'forearm.{s}', f'lowerarm02.{s}'), (f'hand.{s}', f'forearm.{s}', f'wrist.{s}')]
    for f in FINGERS:
        k = int(f[-1])
        BONES.append((f'{f}.{s}', f'hand.{s}' if k == 1 else f'{f[:-1]}{k-1}.{s}', f'{f}.{s}'))
    BONES += [(f'thigh.{s}', 'hips', f'upperleg01.{s}'), (f'shin.{s}', f'thigh.{s}', f'lowerleg01.{s}'), (f'foot.{s}', f'shin.{s}', f'foot.{s}'),
              (f'toe.{s}', f'foot.{s}', f'toe3-1.{s}')]
NAMES = [b[0] for b in BONES]
ALIAS = {'root': 'hips', 'spine05': 'spine', 'spine01': 'chest'}
for s in SIDES:
    ALIAS[f'pelvis.{s}'] = 'hips'
    for k in range(1, 6):
        ALIAS[f'toe{k}-1.{s}'] = f'toe.{s}'

CAST = {
    'striker_a': dict(muscle=0.55, lean=0.35, height=1.80, race='caucasian', skin='young_caucasian_male2/young_lightskinned_male_diffuse2.png', hair='short02',
                      brows='eyebrow010', hairTint=(0.30, 0.22, 0.16), gloves=False,
                      face=[('head/head-oval', 0.5), ('chin/chin-prominent-incr', 0.3), ('nose/nose-curve-convex', 0.25)]),
    'striker_b': dict(muscle=0.7, lean=0.3, height=1.84, race='african', skin='young_african_male/young_darkskinned_male_diffuse.png', hair='short04',
                      brows='eyebrow010', hairTint=(0.05, 0.045, 0.04), gloves=False,
                      face=[('head/head-rectangular', 0.35), ('chin/chin-width-incr', 0.3)]),
    'keeper_a': dict(muscle=0.6, lean=0.25, height=1.92, race='caucasian', skin='young_caucasian_male/young_lightskinned_male_diffuse.png', hair='short01',
                     brows='eyebrow002', hairTint=(0.13, 0.095, 0.07), gloves=True,
                     face=[('head/head-square', 0.4), ('chin/chin-height-incr', 0.3), ('nose/nose-greek-incr', 0.3)]),
    'keeper_b': dict(muscle=0.55, lean=0.35, height=1.90, race='asian', skin='young_asian_male/young_lightskinned_male_diffuse3.png', hair='short04',
                     brows='eyebrow010', hairTint=(0.045, 0.04, 0.04), gloves=True,
                     face=[('head/head-oval', 0.4), ('chin/chin-prominent-incr', 0.2)]),
}


# ---------------------------------------------------------------- mesh helpers
def triangulate(faces):
    out = []
    for f in faces:
        for i in range(1, len(f) - 1):
            out.append((f[0], f[i], f[i + 1]))
    return np.array(out, int)


def normals(P, T):
    n = np.zeros_like(P)
    fn = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    for k in range(3):
        np.add.at(n, T[:, k], fn)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def clip(A, faces, field):
    """Keep the part of the mesh where field >= 0. A holds every per-vertex attribute, interpolated at the cut."""
    A, cache, out = list(A), {}, []
    for f in faces:
        poly = []
        for i, a in enumerate(f):
            b = f[(i + 1) % len(f)]
            fa, fb = field[a], field[b]
            if fa >= 0:
                poly.append(a)
            if (fa >= 0) != (fb >= 0):
                key = (min(a, b), max(a, b))
                if key not in cache:
                    t = fa / (fa - fb)
                    cache[key] = len(A)
                    A.append(A[a] + (A[b] - A[a]) * t)
                poly.append(cache[key])
        if len(poly) >= 3:
            out.append(poly)
    return np.array(A), triangulate(out)


def compact(A, T):
    used, inv = np.unique(T, return_inverse=True)
    return A[used], inv.reshape(T.shape)


def subdivide(A, T):
    e = np.sort(np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), axis=1)
    uniq, inv = np.unique(e, axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    n, m = len(A), len(T)
    ab, bc, ca = inv[:m] + n, inv[m:2 * m] + n, inv[2 * m:] + n
    a, b, c = T.T
    T2 = np.concatenate([np.stack(x, 1) for x in ((a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca))])
    return np.concatenate([A, (A[uniq[:, 0]] + A[uniq[:, 1]]) / 2]), T2


def boundary(T):
    e = np.sort(np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), axis=1)
    u, c = np.unique(e, axis=0, return_counts=True)
    return u[c == 1]


def relax(P, T, rounds, amount=0.5):
    """Laplacian smoothing; open hems only slide along themselves so they stay clean."""
    n = len(P)
    e = np.unique(np.sort(np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), axis=1), axis=0)
    be = boundary(T)
    onb = np.zeros(n, bool)
    onb[be.ravel()] = True
    for _ in range(rounds):
        s, c = np.zeros_like(P), np.zeros(n)
        for a, b in ((0, 1), (1, 0)):
            ok = ~onb[e[:, a]]
            np.add.at(s, e[ok, a], P[e[ok, b]]); np.add.at(c, e[ok, a], 1)
            np.add.at(s, be[:, a], P[be[:, b]]); np.add.at(c, be[:, a], 1)
        P = P + (s / np.maximum(c, 1)[:, None] - P) * amount
    return P


def ramp(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- character
class Character:
    def __init__(self, name, spec, base, uv, faces, rig):
        self.name, self.spec, self.parts = name, spec, []
        V = base.copy()
        m, lean = spec['muscle'], spec['lean']
        # Macro targets combine multiplicatively: (muscle) x (weight).
        for mu, mw in (('averagemuscle', 1 - m), ('maxmuscle', m)):
            for we, ww in (('averageweight', 1 - lean), ('minweight', lean)):
                w = mw * ww
                apply_target(V, f'macrodetails/universal-male-young-{mu}-{we}', w)
                apply_target(V, f'macrodetails/height/male-young-{mu}-{we}-maxheight', w * 0.35)
                apply_target(V, f'macrodetails/proportions/male-young-{mu}-{we}-idealproportions', w * 0.6)
        apply_target(V, f'macrodetails/{spec["race"]}-male-young', 1)
        for t, w in spec['face']:
            apply_target(V, t, w)
        body_ids = sorted({i for f, _, g in faces if g == 'body' for i in f})
        V *= spec['height'] / (V[body_ids, 1].max() - V[body_ids, 1].min())
        self.V, self.uv, self.faces = V, uv, faces
        self.unit = spec['height'] / 16.66  # metres per original decimetre-ish unit

        n = len(NAMES)
        W = np.zeros((len(V), n))
        for b, pairs in rig.weights.items():
            g = b
            while g not in ALIAS and self.game_bone(g) is None:
                g = rig.bones[g]['parent']
            j = NAMES.index(ALIAS.get(g) or self.game_bone(g))
            ids = np.array([p[0] for p in pairs], int)
            np.add.at(W, (ids, j), np.array([p[1] for p in pairs]))
        W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
        self.W = W
        self.J = {}
        for g, _, src in BONES:
            self.J[g] = (rig.head(V, 'upperleg01.L') + rig.head(V, 'upperleg01.R')) / 2 if g == 'hips' else rig.head(V, src)
        self.toe_tip = {s: rig.tail(V, f'toe3-3.{s}') for s in SIDES}
        self.finger_tip = {s: rig.tail(V, f'finger3-3.{s}') for s in SIDES}
        self.build()

    @staticmethod
    def game_bone(b):
        for g, _, src in BONES[1:]:
            if src == b:
                return g
        return None

    def col(self, *names):
        return self.W[:, [NAMES.index(n) for n in names]].sum(1)

    def along(self, P, a, b):
        d = self.J[b] - self.J[a]
        L = np.linalg.norm(d)
        return (P - self.J[a]) @ d / L, L

    def limb(self, P, a, b):
        """Signed distance along the limb on each vertex's own side, and the limb length."""
        l, L = self.along(P, f'{a}.L', f'{b}.L')
        r, _ = self.along(P, f'{a}.R', f'{b}.R')
        return np.where(P[:, 0] > 0, l, r), L

    def fields(self, P, W):
        """Signed 'inside the garment' distances in metres for each kit piece."""
        arm = W[:, [i for i, n in enumerate(NAMES) if n.split('.')[0] in ('upperarm', 'forearm', 'twist', 'hand') or n.startswith('finger')]].sum(1)
        t_arm, L_arm = self.limb(P, 'upperarm', 'forearm')
        t_thigh, L_thigh = self.limb(P, 'thigh', 'shin')
        t_shin, L_shin = self.limb(P, 'shin', 'foot')
        neck = self.J['neck']
        hip_y = self.J['hips'][1]
        sleeve = 1.12 if self.spec['gloves'] else 0.74
        t_fore, L_fore = self.limb(P, 'forearm', 'hand')
        collar = -0.006 - ((P[:, 1] - neck[1]) * 0.9 + (P[:, 2] - neck[2]) * 0.42)
        if self.spec['gloves']:  # long goalkeeper sleeves run to just above the wrist
            cut = np.where(arm > 0.5, L_fore * 0.93 - t_fore, 1)
        else:
            cut = np.where(arm > 0.5, L_arm * sleeve - t_arm, 1)
        hem = np.where(arm > 0.5, 1, P[:, 1] - (hip_y - 0.045))
        return dict(
            jersey=np.minimum(np.minimum(cut, hem), np.where(P[:, 1] > neck[1] - 0.15, collar, 1)),
            shorts=np.where(arm > 0.5, -1, np.minimum(hip_y + 0.1 - P[:, 1], L_thigh * 0.74 - t_thigh)),
            socks=np.where(P[:, 1] < self.J['shin.L'][1] + 0.05, np.minimum(t_shin - L_shin * 0.13, P[:, 1] - (self.J['foot.L'][1] - 0.035)), -1),
            thigh=(t_thigh, L_thigh), shin=(t_shin, L_shin), arm=arm)

    def garment(self, name, depth, smoothing, push):
        """Cut one kit piece out of the MakeHuman 'tights' shell, smooth away anatomy, and hang it off the body."""
        quads = [f for f, _, g in self.faces if g == 'helper-tights']
        A = np.concatenate([self.V, self.W], 1)
        A, T = clip(A, quads, self.fields(self.V, self.W)[name])
        A, T = compact(A, T)
        for _ in range(depth):
            A, T = subdivide(A, T)
            A[:, :3] = relax(A[:, :3], T, 2)
        P, W = A[:, :3], A[:, 3:]
        P = relax(P, T, smoothing)
        N = normals(P, T)
        P = P + N * push(P, N, W)[:, None]
        P = relax(P, T, 1)
        self.add(name, P, T, W, self.planar_uv(name, P, normals(P, T), T))

    def planar_uv(self, name, P, N, T):
        """Front half of the texture is u 0..0.5, back half 0.5..1, in metres-proportional coordinates."""
        c = (P[:, 2][T].mean(1), N[:, 2][T].mean(1))
        back = c[1] < 0
        lo, hi = P.min(0), P.max(0)
        w = max(-lo[0], hi[0]) * 1.02
        u = 0.25 + 0.25 * P[:, 0] / w
        v = (hi[1] - P[:, 1]) / (hi[1] - lo[1])
        if name == 'jersey':
            self.jersey_box = [float(w), float(lo[1]), float(hi[1])]
        self._split = back
        return np.stack([u, v], 1)

    def add(self, name, P, T, W, uv, face_uv=None):
        """Register a part. Corner UVs split vertices where needed; normals stay smooth across UV seams."""
        N = normals(P, T)
        if name in ('jersey', 'shorts', 'socks'):
            fu = uv[T].copy()
            fu[self._split, :, 0] = 1.0 - fu[self._split, :, 0]
            face_uv = fu
        if face_uv is None:
            face_uv = uv[T]
        key = np.concatenate([T.reshape(-1, 1), np.round(face_uv.reshape(-1, 2) * 16384)], 1).astype(np.int64)
        u, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        idx = u[:, 0]
        self.parts.append(dict(name=name, P=P[idx], N=N[idx], uv=face_uv.reshape(-1, 2)[first], W=W[idx], T=inv.reshape(-1, 3)))

    def proxy(self, name, path, hide=None):
        p = Proxy(f'{PACK}/{path}')
        P = p.fit(self.V)
        W = p.skin(self.W)
        W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
        faces = [f for f, _, _ in p.faces]
        uvs = [u for _, u, _ in p.faces]
        if hide is not None:
            keep = [not hide(P[f]).all() for f in faces]
            faces = [f for f, k in zip(faces, keep) if k]
            uvs = [f for f, k in zip(uvs, keep) if k]
        uv = p.uv.copy()
        uv[:, 1] = 1 - uv[:, 1]
        self.add(name, P, triangulate(faces), W, None, uv[triangulate(uvs)])
        return p, P

    def build(self):
        J, gk = self.J, self.spec['gloves']
        rng = np.random.default_rng(7)
        phase = rng.uniform(0, 6.28, 12)

        def folds(P, scale, amp):
            """Soft directional cloth folds: a few incommensurate waves, never a visible repeat."""
            a = np.arctan2(P[:, 2], P[:, 0])
            y = P[:, 1] * scale
            return amp * (np.sin(5 * a + 9 * y + phase[0]) * np.sin(3 * y + phase[1]) + 0.6 * np.sin(9 * a - 14 * y + phase[2]) + 0.4 * np.sin(13 * a + 23 * y + phase[3]))

        chest_y, hip_y, sh = J['chest'][1], J['hips'][1], J['upperarm.L']

        def jersey(P, N, W):
            arm = self.fields(P, W)['arm']
            drop = ramp(chest_y + 0.12, hip_y, P[:, 1])
            t, L = self.limb(P, 'upperarm', 'forearm')
            body = 0.012 + 0.034 * drop + folds(P, 2.2, 0.0034) * (0.3 + drop) + 0.012 * drop * np.clip(-N[:, 2], 0, 1)
            sleeve = (0.006 + 0.008 * ramp(-0.05, L, t)) if gk else 0.009 + 0.021 * ramp(0, L * 0.74, t)
            return body * (1 - arm) + (sleeve + folds(P, 5, 0.002)) * arm

        def shorts(P, N, W):
            t, L = self.limb(P, 'thigh', 'shin')
            return 0.008 + 0.032 * ramp(-0.05, L * 0.74, t) + folds(P, 2.6, 0.0034) * ramp(0, L * 0.5, t)

        def socks(P, N, W):
            t, L = self.limb(P, 'shin', 'foot')
            guard = np.clip(N[:, 2], 0, 1) ** 2 * ramp(0.2 * L, 0.32 * L, t) * (1 - ramp(0.68 * L, 0.8 * L, t))
            cuff = 1 - ramp(0.13 * L, 0.2 * L, t)
            return 0.0035 + 0.006 * guard + 0.002 * cuff + 0.0006 * np.sin(t * 900) * (1 - guard)

        self.garment('jersey', 2, 26, jersey)
        self.garment('shorts', 2, 22, shorts)
        self.garment('socks', 1, 2, socks)
        ankle = J['foot.L'][1]
        boots, _ = self.proxy('boots', 'clothes/shoes05/shoes05.mhclo', hide=lambda q: q[:, 1] > ankle + 0.02)
        self.proxy('eyes', '../mh_eyes/high-poly.mhclo')
        self.proxy('hair', f'hair/{self.spec["hair"]}/{self.spec["hair"]}.mhclo')
        self.proxy('brows', f'eyebrows/{self.spec["brows"]}/{self.spec["brows"]}.mhclo')
        self.proxy('lashes', 'eyelashes/eyelashes01/eyelashes01.mhclo')
        self.skin(boots, ankle, gk)

    def skin(self, boots, ankle, gk):
        """Bare body: everything hidden under the kit is removed so it can never poke through."""
        f = self.fields(self.V, self.W)
        margin = 0.035
        covered = (f['jersey'] > margin) | (f['shorts'] > margin) | (f['socks'] > margin) | (self.V[:, 1] < ankle + 0.01)
        covered &= ~((f['jersey'] > margin) & (self.V[:, 1] > self.J['neck'][1] - 0.02))
        body = [(q, u) for q, u, g in self.faces if g == 'body']
        fore, L_fore = self.limb(self.V, 'forearm', 'hand')
        hand = self.W[:, [i for i, n in enumerate(NAMES) if n.startswith(('hand', 'finger'))]].sum(1) > 0.5
        gloved = (hand | ((f['arm'] > 0.5) & (fore > L_fore * 0.8))) if gk else np.zeros(len(self.V), bool)
        uv = self.uv.copy()
        uv[:, 1] = 1 - uv[:, 1]
        keep = [(q, u) for q, u in body if not covered[q].all() and not gloved[q].all()]
        self.add('skin', self.V, triangulate([q for q, _ in keep]), self.W, None, uv[triangulate([u for _, u in keep])])
        if gk:
            g = [(q, u) for q, u in body if gloved[q].all()]
            T, Tu = triangulate([q for q, _ in g]), triangulate([u for _, u in g])
            P = relax(self.V, T, 2, 0.4)
            used = np.unique(T)
            N = normals(P, T)
            out = np.zeros(len(P))
            cuff = ramp(L_fore * 0.95, L_fore * 0.8, fore) * (~hand)
            out[used] = 0.0065 + 0.006 * cuff[used]
            self.add('gloves', P + N * out[:, None], T, self.W, None, uv[Tu])

    # ------------------------------------------------------------ export
    def export(self):
        ground = min(p['P'][:, 1].min() for p in self.parts if p['name'] == 'boots')
        shift = np.array([0, -ground, 0])
        J = {k: v + shift for k, v in self.J.items()}
        rig = dict(name=self.name, height=self.spec['height'],
                   bones=[dict(name=n, parent=NAMES.index(p) if p else -1, pos=[round(float(x), 5) for x in J[n]]) for n, p, _ in BONES],
                   toeTip={s: [round(float(x), 5) for x in self.toe_tip[s] + shift] for s in SIDES},
                   fingerTip={s: [round(float(x), 5) for x in self.finger_tip[s] + shift] for s in SIDES})
        g = Gltf()
        g.skeleton(J)
        tris = 0
        for p in self.parts:
            order = np.argsort(-p['W'], axis=1)[:, :4]
            w = np.take_along_axis(p['W'], order, 1)
            w /= np.maximum(w.sum(1, keepdims=True), 1e-9)
            wi = np.round(w * 255).astype(int)
            wi[:, 0] += 255 - wi.sum(1)
            order[wi == 0] = 0
            g.mesh(p['name'], p['P'] + shift, p['N'], p['uv'], order, wi, p['T'])
            tris += len(p['T'])
        os.makedirs(OUT, exist_ok=True)
        size = g.write(f'{OUT}/{self.name}.glb', dict(jerseyBox=[self.jersey_box[0], self.jersey_box[1] + shift[1], self.jersey_box[2] + shift[1]], hairTint=self.spec['hairTint']))
        json.dump(rig, open(f'{OUT}/{self.name}.rig.json', 'w'), separators=(',', ':'))
        print(f'{self.name}: {tris} tris, {size // 1024} KB,', ', '.join(f"{p['name']} {len(p['T'])}" for p in self.parts))


class Gltf:
    def __init__(self):
        self.bin, self.views, self.acc, self.nodes, self.meshes, self.mats, self.scene = bytearray(), [], [], [], [], [], []

    def data(self, arr, ctype, kind, target=None, norm=False, minmax=False):
        while len(self.bin) % 4:
            self.bin.append(0)
        raw = arr.tobytes()
        v = dict(buffer=0, byteOffset=len(self.bin), byteLength=len(raw))
        if target:
            v['target'] = target
        self.bin += raw
        self.views.append(v)
        a = dict(bufferView=len(self.views) - 1, componentType=ctype, count=len(arr), type=kind)
        if norm:
            a['normalized'] = True
        if minmax:
            a['min'], a['max'] = arr.min(0).tolist(), arr.max(0).tolist()
        self.acc.append(a)
        return len(self.acc) - 1

    def skeleton(self, J):
        for n, p, _ in BONES:
            t = J[n] - (J[p] if p else 0)
            self.nodes.append(dict(name=n.replace('.', '_'), translation=[float(x) for x in t]))
        for i, (n, p, _) in enumerate(BONES):
            if p:
                self.nodes[NAMES.index(p)].setdefault('children', []).append(i)
        m = np.tile(np.eye(4, dtype=np.float32), (len(BONES), 1, 1))
        for i, (n, _, _) in enumerate(BONES):
            m[i, 3, :3] = -J[n]  # column-major inverse translation
        self.ibm = self.data(m.reshape(-1, 16).astype(np.float32), 5126, 'MAT4')
        self.scene.append(0)

    def mesh(self, name, P, N, uv, joints, weights, T):
        prim = dict(attributes=dict(
            POSITION=self.data(P.astype(np.float32), 5126, 'VEC3', 34962, minmax=True),
            NORMAL=self.data(N.astype(np.float32), 5126, 'VEC3', 34962),
            TEXCOORD_0=self.data(uv.astype(np.float32), 5126, 'VEC2', 34962),
            JOINTS_0=self.data(joints.astype(np.uint8), 5121, 'VEC4', 34962),
            WEIGHTS_0=self.data(weights.astype(np.uint8), 5121, 'VEC4', 34962, norm=True)),
            indices=self.data(T.reshape(-1).astype(np.uint16 if len(P) < 65536 else np.uint32), 5123 if len(P) < 65536 else 5125, 'SCALAR', 34963),
            material=len(self.mats))
        self.mats.append(dict(name=name))
        self.meshes.append(dict(name=name, primitives=[prim]))
        self.nodes.append(dict(name=f'mesh_{name}', mesh=len(self.meshes) - 1, skin=0))
        self.scene.append(len(self.nodes) - 1)

    def write(self, path, extras):
        while len(self.bin) % 4:
            self.bin.append(0)
        j = dict(asset=dict(version='2.0', generator='build_characters.py', copyright='CC0 1.0. Derived from MakeHuman CC0 assets.', extras=extras), scene=0,
                 scenes=[dict(nodes=self.scene)], nodes=self.nodes, meshes=self.meshes, materials=self.mats,
                 skins=[dict(joints=list(range(len(BONES))), inverseBindMatrices=self.ibm, skeleton=0)],
                 accessors=self.acc, bufferViews=self.views, buffers=[dict(byteLength=len(self.bin))])
        s = json.dumps(j, separators=(',', ':')).encode()
        s += b' ' * (-len(s) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(s) + len(self.bin)))
            f.write(struct.pack('<II', len(s), 0x4E4F534A) + s)
            f.write(struct.pack('<II', len(self.bin), 0x004E4942) + bytes(self.bin))
        return os.path.getsize(path)


def textures():
    def save(src, dst, size, mode='RGB', q=88):
        im = Image.open(src).convert(mode)
        if max(im.size) > size:
            im = im.resize((size, size * im.size[1] // im.size[0]), Image.LANCZOS)
        im.save(f'{OUT}/{dst}', quality=q, method=6)

    os.makedirs(OUT, exist_ok=True)
    for name, spec in CAST.items():
        save(f'{PACK}/skins/{spec["skin"]}', f'{name}_skin.webp', 2048)
    for h in sorted({s['hair'] for s in CAST.values()}):
        save(f'{PACK}/hair/{h}/{h}_diffuse.png', f'hair_{h}.webp', 1024, 'RGBA')
    for b in sorted({s['brows'] for s in CAST.values()}):
        save(f'{PACK}/eyebrows/{b}/{b}.png', f'{b}.webp', 512, 'RGBA')
    save(f'{PACK}/eyelashes/eyelashes01/eyelashes01.png', 'lashes.webp', 512, 'RGBA')
    save(f'{DATA}/eyes/materials/brown_eye.png', 'eye.webp', 512, 'RGBA')


def main():
    link = f'{PACK}/../mh_eyes'
    if not os.path.exists(link):
        os.symlink(f'{DATA}/eyes/high-poly', link)
    V, uv, faces = load_obj(f'{DATA}/3dobjs/base.obj')
    rig = Rig()
    want = [a for a in sys.argv[1:] if a in CAST] or list(CAST)
    if '--no-textures' not in sys.argv:
        textures()
    # Forked workers share the parsed base mesh.
    jobs = [mp.get_context('fork').Process(target=lambda n: Character(n, CAST[n], V, uv, faces, rig).export(), args=(n,)) for n in want]
    [j.start() for j in jobs]
    [j.join() for j in jobs]
    sys.exit(any(j.exitcode for j in jobs))


if __name__ == '__main__':
    main()
