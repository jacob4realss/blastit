#!/usr/bin/env python3
"""
Builds the bodies of the eleven-a-side match from CC0 MakeHuman data, in two families: outfield players and
goalkeepers. Everybody in a family shares one topology, one skinning and one texture layout. What differs is a set
of body shapes and a set of faces, so the game can mix a different person for every shirt out of a few megabytes.

  python3 tools/assets/build_squad.py <work dir> && node tools/assets/build_squad_lods.mjs <work dir>

The first step writes full-detail parts to the work directory; the second makes the four levels of detail and
public/assets/characters/{outfield,keeper}.glb. Reuses the garment cutting of build_characters.py.
"""
import json
import multiprocessing as mp
import os
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mh import DATA, PACK, Proxy, Rig, apply_target, load_obj
from build_characters import ALIAS, BONES, NAMES, OUT, SIDES, Character, boundary, clip, compact, normals, ramp, relax, subdivide, triangulate

LR = lambda t, w: [(f'l-{t}', w), (f'r-{t}', w)]
leg = lambda t, w: [(f'armslegs/{s}-{t}', w) for s in ('l', 'r')]
# Seven kinds of footballer. Muscle and lean mix the macro shapes; the rest are regional: nobody is a scaled copy.
SHAPES = {
    'outfield': {
        'winger': dict(muscle=0.42, lean=0.62, height=1.72, more=[('torso/torso-scale-horiz-decr', 0.25), ('torso/torso-vshape-incr', 0.15)] + leg('lowerleg-muscle-incr', 0.35) + leg('upperleg-muscle-incr', 0.3) + leg('upperarm-muscle-decr', 0.25)),
        'creator': dict(muscle=0.34, lean=0.7, height=1.77, more=[('torso/torso-scale-horiz-decr', 0.32), ('torso/torso-muscle-pectoral-decr', 0.3), ('neck/neck-scale-horiz-decr', 0.25), ('armslegs/upperlegs-height-incr', 0.12)] + leg('upperarm-muscle-decr', 0.35) + leg('lowerleg-scale-horiz-decr', 0.15)),
        'engine': dict(muscle=0.55, lean=0.42, height=1.80, more=leg('upperleg-muscle-incr', 0.15)),
        'anchor': dict(muscle=0.56, lean=0.5, height=1.88, more=[('armslegs/lowerlegs-height-incr', 0.3), ('armslegs/upperlegs-height-incr', 0.22), ('torso/torso-scale-vert-incr', 0.1), ('measure/measure-shoulder-dist-incr', 0.15)]),
        'stopper': dict(muscle=0.88, lean=0.05, height=1.90, more=[('torso/torso-scale-horiz-incr', 0.35), ('torso/torso-scale-depth-incr', 0.2), ('neck/neck-scale-horiz-incr', 0.3), ('measure/measure-shoulder-dist-incr', 0.3)] + leg('upperarm-shoulder-muscle-incr', 0.35) + leg('upperleg-muscle-incr', 0.25)),
        'striker': dict(muscle=0.86, lean=0.34, height=1.82, more=[('torso/torso-vshape-incr', 0.45), ('torso/torso-muscle-pectoral-incr', 0.3), ('torso/torso-muscle-dorsi-incr', 0.3)] + leg('upperleg-muscle-incr', 0.55) + leg('lowerleg-muscle-incr', 0.35) + leg('upperarm-muscle-incr', 0.3)),
    },
    'keeper': {
        'reach': dict(muscle=0.6, lean=0.45, height=1.94, more=[('armslegs/upperlegs-height-incr', 0.2), ('armslegs/lowerlegs-height-incr', 0.2), ('measure/measure-shoulder-dist-incr', 0.25)] + leg('upperarm-scale-vert-incr', 0.12)),
        'wall': dict(muscle=0.82, lean=0.12, height=1.91, more=[('torso/torso-scale-horiz-incr', 0.3), ('torso/torso-vshape-incr', 0.3), ('neck/neck-scale-horiz-incr', 0.25)] + leg('upperarm-shoulder-muscle-incr', 0.3)),
    },
}
f2 = lambda d, t, w: [(f'{d}/{s}-{t}', w) for s in ('l', 'r')]
# Invented faces. Each is a heritage, a touch of age and a handful of features; the game mixes two for each player.
FACES = [
    dict(race='caucasian', old=0.10, more=[('head/head-oval', 0.5), ('chin/chin-prominent-incr', 0.3), ('nose/nose-curve-convex', 0.25), ('chin/chin-width-incr', 0.2)]),
    dict(race='caucasian', old=0.22, more=[('head/head-square', 0.55), ('chin/chin-height-incr', 0.08), ('nose/nose-greek-incr', 0.3), ('forehead/forehead-trans-backward', 0.25)] + f2('cheek', 'cheek-bones-incr', 0.3)),
    dict(race='caucasian', old=0.05, more=[('head/head-rectangular', 0.5), ('nose/nose-hump-incr', 0.45), ('nose/nose-scale-vert-incr', 0.3), ('head/head-fat-decr', 0.5), ('mouth/mouth-scale-horiz-incr', 0.2)]),
    dict(race='caucasian', old=0.16, more=[('head/head-round', 0.35), ('chin/chin-cleft-incr', 0.4), ('nose/nose-width2-incr', 0.25), ('chin/chin-prominent-decr', 0.15)] + f2('eyes', 'eye-eyefold-down', 0.3)),
    dict(race='caucasian', mix=('african', 0.35), old=0.08, more=[('head/head-oval', 0.35), ('nose/nose-curve-convex', 0.35), ('chin/chin-prominent-incr', 0.35), ('mouth/mouth-lowerlip-volume-incr', 0.25)] + f2('cheek', 'cheek-inner-decr', 0.3)),
    dict(race='caucasian', mix=('african', 0.45), old=0.18, more=[('head/head-square', 0.3), ('nose/nose-scale-horiz-incr', 0.25), ('nose/nose-hump-incr', 0.25), ('forehead/forehead-temple-decr', 0.3)] + f2('cheek', 'cheek-bones-incr', 0.35)),
    dict(race='african', old=0.05, more=[('head/head-rectangular', 0.35), ('chin/chin-width-incr', 0.3)]),
    dict(race='african', old=0.18, more=[('head/head-oval', 0.45), ('chin/chin-prominent-incr', 0.35), ('nose/nose-width3-decr', 0.35), ('head/head-fat-decr', 0.4)] + f2('cheek', 'cheek-bones-incr', 0.3)),
    dict(race='african', old=0.10, more=[('head/head-square', 0.35), ('forehead/forehead-nubian-incr', 0.3), ('mouth/mouth-scale-horiz-incr', 0.2)]),
    dict(race='asian', old=0.08, more=[('head/head-oval', 0.4), ('chin/chin-prominent-incr', 0.3)]),
    dict(race='asian', old=0.14, more=[('head/head-square', 0.35), ('nose/nose-greek-incr', 0.25), ('head/head-fat-decr', 0.3)] + f2('cheek', 'cheek-bones-incr', 0.25)),
]
HAIRS = ['short02', 'short04', 'short01', 'short03', 'afro01']
# Where each part's own 0..1 sits on a player's sheet: u, v, width, height. Kept in the file for the game to read.
SHEET = dict(jersey=[0, 0, 1, 0.5], shorts=[0, 0.5, 0.5, 0.25], face=[0.5, 0.5, 0.3125, 0.5], skin=[0, 0.75, 0.25, 0.25], socks=[0.25, 0.75, 0.125, 0.25], hair=[0.8125, 0.5, 0.1875, 0.25],
             boots=[0.8125, 0.75, 0.1875, 0.25], eyes=[0.375, 0.75, 0.125, 0.125], brows=[0.375, 0.875, 0.0625, 0.0625], gloves=[0.4375, 0.875, 0.0625, 0.0625], trim=[0.375, 0.9375, 0.0625, 0.0625], studs=[0.4375, 0.9375, 0.0625, 0.0625])
# The part of the skin picture that holds the head: x, y, width, height.
FACE = [0.632, 0.172, 0.366, 0.688]


def macro(V, spec):
    m, lean = spec['muscle'], spec['lean']
    for mu, mw in (('averagemuscle', 1 - m), ('maxmuscle', m)):
        for we, ww in (('averageweight', 1 - lean), ('minweight', lean)):
            w = mw * ww
            apply_target(V, f'macrodetails/universal-male-young-{mu}-{we}', w)
            apply_target(V, f'macrodetails/height/male-young-{mu}-{we}-maxheight', w * 0.35)
            apply_target(V, f'macrodetails/proportions/male-young-{mu}-{we}-idealproportions', w * 0.6)


class Shape(Character):
    """One body. The first of a family decides the topology; the others follow it vertex for vertex."""

    def __init__(self, spec, base, uv, faces, rig, W, gloves, ref=None, face=None):
        self.spec = dict(spec, gloves=gloves, hair=HAIRS[0], brows='eyebrow010')
        self.uv, self.faces, self.rig, self.W, self.ref = uv, faces, rig, W, ref
        self.parts = []
        V = base.copy()
        macro(V, spec)
        apply_target(V, 'macrodetails/caucasian-male-young', 0.5)
        for t, w in spec['more']:
            apply_target(V, t, w)
        body = sorted({i for f, _, g in faces if g == 'body' for i in f})
        k = spec['height'] / (V[body, 1].max() - V[body, 1].min())
        if face is not None:
            F = V.copy()
            apply_target(F, 'macrodetails/caucasian-male-young', -0.5)
            young = (1 - face['old'])
            mix = face.get('mix')
            for r, w in ([(face['race'], 1 - (mix[1] if mix else 0))] + ([mix] if mix else [])):
                apply_target(F, f'macrodetails/{r}-male-young', w * young)
                apply_target(F, f'macrodetails/{r}-male-old', w * face['old'])
            for t, w in face['more']:
                apply_target(F, t, w)
            # Only the head changes, fading out down the neck.
            y0, y1 = rig.head(V, 'neck01')[1], rig.head(V, 'neck03')[1]
            V = V + (F - V) * ramp(y0, y1, V[:, 1])[:, None]
        V *= k
        self.V = V
        self.J = {g: (rig.head(V, 'upperleg01.L') + rig.head(V, 'upperleg01.R')) / 2 if g == 'hips' else rig.head(V, src) for g, _, src in BONES}
        self.toe_tip = {s: rig.tail(V, f'toe3-3.{s}') for s in SIDES}
        self.finger_tip = {s: rig.tail(V, f'finger3-3.{s}') for s in SIDES}
        self.only_head = face is not None
        self.build()

    def fields(self, P, W):
        f = super().fields(P, W)
        # Socks end inside the boot: the cut slopes up toward the laces.
        a = self.J['foot.L']
        f['socks'] = np.minimum(f['socks'], P[:, 1] - (a[1] - 0.03) - 1.25 * np.maximum(0, P[:, 2] - a[2] + 0.004))
        return f

    # -- shared topology -------------------------------------------------------------------------------
    def fixed(self, key, make):
        """Worked out once by the family's first body, reused by the rest."""
        if self.ref is None:
            self.memo = getattr(self, 'memo', {})
            if key not in self.memo:
                self.memo[key] = make()
            return self.memo[key]
        return self.ref.memo[key]

    def garment(self, name, depth, smoothing, push):
        if self.only_head:
            return
        def cut():
            quads = [f for f, _, g in self.faces if g == 'helper-tights']
            n = len(self.V)
            field = self.fields(self.V, self.W)[name]
            # Remember each cut vertex as a point on an edge of the base mesh.
            A = np.concatenate([np.arange(n)[:, None], np.arange(n)[:, None], np.zeros((n, 1))], 1).astype(float)
            A, cache, out = list(A), {}, []
            for f in quads:
                poly = []
                for i, a in enumerate(f):
                    b = f[(i + 1) % len(f)]
                    fa, fb = field[a], field[b]
                    if fa >= 0:
                        poly.append(a)
                    if (fa >= 0) != (fb >= 0):
                        key = (min(a, b), max(a, b))
                        if key not in cache:
                            cache[key] = len(A)
                            A.append(np.array([a, b, fa / (fa - fb)]))
                        poly.append(cache[key])
                if len(poly) >= 3:
                    out.append(poly)
            A, T = compact(np.array(A), triangulate(out))
            return A[:, 0].astype(int), A[:, 1].astype(int), A[:, 2:3], T
        a, b, t, T = self.fixed(f'cut-{name}', cut)
        A = np.concatenate([self.V, self.W], 1)
        A = A[a] * (1 - t) + A[b] * t
        for _ in range(depth):
            A, T = subdivide(A, T)
            A[:, :3] = relax(A[:, :3], T, 2)
        P, W = A[:, :3], A[:, 3:]
        if name == 'jersey':
            # The tail of a shirt lies over both thighs and follows neither.
            legs = [NAMES.index(f'thigh.{s}') for s in SIDES]
            W[:, NAMES.index('hips')] += W[:, legs].sum(1) * 0.8
            W[:, legs] *= 0.2
        P = relax(P, T, smoothing)
        N = normals(P, T)
        P = P + N * push(P, N, W)[:, None]
        if name == 'jersey' and not self.spec['gloves']:
            t, L = self.limb(P, 'upperarm', 'forearm')
            P = P + N * (0.013 * ramp(0.02, L * 0.7, t) * ramp(0.3, 0.8, self.fields(P, W)['arm']))[:, None]
        if name == 'socks':
            t, L = self.limb(P, 'shin', 'foot')
            P = P + N * (0.0055 * (1 - ramp(L * 0.14, L * 0.34, t)))[:, None]
        if name == 'jersey':
            P = self.hang(P, T, W)
        P = relax(P, T, 1)
        uv = self.fixed(f'uv-{name}', lambda: (self.planar_uv(name, P, normals(P, T), T), self._split, getattr(self, 'jersey_box', None)))
        uv, split, self.jersey_box = uv[0], uv[1], uv[2] or getattr(self, 'jersey_box', None)
        fu = uv[T].copy()
        fu[split, :, 0] = 1.0 - fu[split, :, 0]
        self.finish(name, P, T, W, fu)

    def hang(self, P, T, W):
        """A shirt does not follow the body down: from the widest point above it falls almost straight."""
        chest, hip = self.J['chest'][1], self.J['hips'][1]
        f = self.fields(P, W)
        arm = f['arm']
        body = (arm < 0.35) & (P[:, 1] < chest + 0.1)
        y0, y1 = P[body, 1].min(), P[body, 1].max()
        ny, na = 44, 72
        cz = np.interp(P[:, 1], np.linspace(y0, y1, 12), [P[body & (abs(P[:, 1] - y) < 0.03), 2].mean() for y in np.linspace(y0, y1, 12)])
        dx, dz = P[:, 0], P[:, 2] - cz
        r, a = np.hypot(dx, dz), (np.arctan2(dz, dx) / (2 * np.pi) + 1) % 1
        g = np.zeros((ny, na))
        iy = np.clip(((y1 - P[:, 1]) / (y1 - y0) * (ny - 1)).round().astype(int), 0, ny - 1)
        ia = (a * na).round().astype(int) % na
        np.maximum.at(g, (iy[body], ia[body]), r[body])
        for y in range(ny):
            ok = np.flatnonzero(g[y])
            if len(ok):
                g[y] = np.interp(np.arange(na), ok, g[y][ok], period=na)
            elif y:
                g[y] = g[y - 1]
        dy = (y1 - y0) / (ny - 1)
        for y in range(1, ny):
            g[y] = np.maximum(g[y], g[y - 1] - 0.16 * dy)
            # Cloth spans hollows such as the small of the back; it cannot follow them inwards.
            wide = np.max([np.roll(g[y], k) - 0.0011 * k * k for k in range(-6, 7)], axis=0)
            g[y] = np.maximum(g[y], wide)
        k = np.exp(-np.arange(-7, 8) ** 2 / 14)
        k /= k.sum()
        g = np.array([np.convolve(np.concatenate([q[-7:], q, q[:7]]), k, 'valid') for q in g])
        fy = np.clip((y1 - P[:, 1]) / (y1 - y0) * (ny - 1), 0, ny - 1.001)
        fa = (a * na) % na
        j, i = fy.astype(int), fa.astype(int)
        u, v = fa - i, fy - j
        at = lambda q, w: g[q, w % na]
        want = (at(j, i) * (1 - u) + at(j, i + 1) * u) * (1 - v) + (at(j + 1, i) * (1 - u) + at(j + 1, i + 1) * u) * v
        fall = ramp(chest + 0.05, chest - 0.14, P[:, 1]) * (1 - ramp(0.15, 0.5, arm))
        # Broad soft folds that deepen toward the hem.
        th = 2 * np.pi * a
        y = P[:, 1]
        # The hem hangs in line with the chest instead of flaring over the hips.
        top = g[: max(1, int((y1 - hip - 0.09) / dy))].max(0)
        want = np.minimum(want, (top[i] * (1 - u) + top[(i + 1) % na] * u) + 0.006)
        fold = (np.sin(6 * th + 7 * y) * np.sin(2 * th - 5 * y + 1) + 0.7 * np.sin(11 * th - 9 * y + 2)) * 0.0045 * ramp(chest - 0.05, hip - 0.05, y)
        grow = np.maximum(want * 0.985 + fold - r, -0.011 * ramp(chest - 0.1, hip, P[:, 1]) - 0.003) * fall
        out = P.copy()
        out[:, 0] += dx / np.maximum(r, 1e-6) * grow
        out[:, 2] += dz / np.maximum(r, 1e-6) * grow
        return out

    def finish(self, name, P, T, W, fu):
        """Collar and cuffs, then turn every open edge in on itself so the cloth has a thickness."""
        N = normals(P, T)
        n = len(P)
        be = boundary(T)
        ring = np.unique(be)
        inner = np.zeros_like(P)
        cnt = np.zeros(n)
        for x, y in ((0, 1), (1, 2), (2, 0), (1, 0), (2, 1), (0, 2)):
            ok = ~np.isin(T[:, y], ring)
            np.add.at(inner, T[ok, x], P[T[ok, y]] - P[T[ok, x]])
            np.add.at(cnt, T[ok, x], 1)
        # Edges on a hem may have no inner neighbour of their own: borrow from along the hem.
        for _ in range(3):
            lone = ring[cnt[ring] == 0]
            if not len(lone):
                break
            for x, y in ((0, 1), (1, 0)):
                ok = np.isin(be[:, x], lone) & (cnt[be[:, y]] > 0)
                np.add.at(inner, be[ok, x], inner[be[ok, y]] / cnt[be[ok, y]][:, None])
                np.add.at(cnt, be[ok, x], 1)
        d = inner[ring]
        d -= N[ring] * (d * N[ring]).sum(1, keepdims=True)
        d /= np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9)
        neck, arm = self.J['neck'], self.fields(P, W)['arm'][ring]
        if name == 'jersey':
            kind = self.fixed('trim', lambda: np.where((P[ring, 1] > neck[1] - 0.16) & (arm < 0.5), 2, np.where(arm >= 0.5, 1, 0)))
        else:
            kind = self.fixed(f'trim-{name}', lambda: np.zeros(len(ring), int))
        at = -np.ones(n, int)
        at[ring] = np.arange(len(ring))
        # Edge direction as the cloth uses it, for faces that look the right way.
        dirs = {}
        for q in (0, 1), (1, 2), (2, 0):
            for x, y in T[:, q]:
                dirs[(x, y)] = True
        edges = self.fixed(f'rim-{name}', lambda: np.array([(x, y) if (x, y) in dirs else (y, x) for x, y in map(tuple, be)]))
        up = np.array([0, 1.0, 0])
        radial = P[ring] - np.array([0, 0, neck[2]])
        radial[:, 1] = 0
        radial /= np.maximum(np.linalg.norm(radial, axis=1, keepdims=True), 1e-9)
        R0, n0 = P[ring], N[ring]
        two, one = (kind == 2)[:, None], (kind == 1)[:, None]
        # A ribbed band: standing at the neck, folded over at the cuffs.
        outer = R0 + np.where(two, up * 0.011 + n0 * 0.0022, np.where(one, -d * 0.012 + n0 * 0.001, -d * 0.002 + n0 * 0.0004))
        top = R0 + np.where(two, up * 0.019 - radial * 0.003, np.where(one, -d * 0.0135 - n0 * 0.0028, -d * 0.0012 - n0 * 0.0036))
        back = R0 + np.where(two, up * 0.004 - radial * 0.0065, np.where(one, d * 0.004 - n0 * 0.0055, d * 0.022 - n0 * 0.0062))
        rings = [R0, outer, top, back]
        m = len(ring)
        P2 = np.concatenate([P] + rings[1:])
        W2 = np.concatenate([W] + [W[ring]] * 3)
        idx = [ring, n + np.arange(m), n + m + np.arange(m), n + 2 * m + np.arange(m)]
        T2, U2 = [T], [fu]
        # Texture: the cloth's own colour at the hem, or the trim swatch (kept in a corner the garment never uses).
        corner = {}
        for tri, u in zip(T, fu):
            for v, c in zip(tri, u):
                if at[v] >= 0 and v not in corner:
                    corner[v] = c
        base_uv = np.array([corner[v] for v in ring])
        sw = np.array([0.012, 0.02])
        band = kind > 0
        for lay in range(3):
            a, b = at[edges[:, 0]], at[edges[:, 1]]
            lo, hi = idx[lay], idx[lay + 1]
            t1 = np.stack([lo[b], lo[a], hi[a]], 1)
            t2 = np.stack([lo[b], hi[a], hi[b]], 1)
            for t3, order in ((t1, (b, a, a)), (t2, (b, a, b))):
                c = np.stack([np.where(band[o][:, None], sw + (o[:, None] % 7) * 0.0002, base_uv[o]) for o in order], 1)
                T2.append(t3)
                U2.append(c)
        shade = np.concatenate([np.ones(n), np.ones(m), np.full(m, 0.85), np.full(m, 0.32)])
        self.part(name, P2, np.concatenate(T2), W2, np.concatenate(U2), shade)

    def part(self, name, P, T, W, face_uv, shade=None):
        """Split vertices at texture seams; `weld` keeps track of who belongs together."""
        def split():
            key = np.concatenate([T.reshape(-1, 1), np.round(face_uv.reshape(-1, 2) * 16384)], 1).astype(np.int64)
            u, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
            return u[:, 0], first, inv.reshape(-1, 3)
        idx, first, tri = self.fixed(f'split-{name}', split)
        self.parts.append(dict(name=name, P=P[idx], T=tri, uv=face_uv.reshape(-1, 2)[first], W=W[idx], weld=idx, shade=None if shade is None else shade[idx], raw=(P, T)))

    def proxy(self, name, path, hide=None):
        if name == 'lashes' or (name == 'boots' and self.only_head):
            return None, None
        if name == 'hair':
            name = f'hair:{HAIRS[0]}'
        if path not in PROXIES:
            PROXIES[path] = Proxy(f'{PACK}/{path}')
        p = PROXIES[path]
        P = p.fit(self.V)
        W = p.skin(self.W)
        W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
        faces = [f for f, _, _ in p.faces]
        uvs = [u for _, u, _ in p.faces]
        if hide is not None:
            keep = self.fixed(f'keep-{name}', lambda: [not hide(P[f]).all() for f in faces])
            faces = [f for f, k in zip(faces, keep) if k]
            uvs = [f for f, k in zip(uvs, keep) if k]
        uv = p.uv.copy()
        uv[:, 1] = 1 - uv[:, 1]
        self.part(name, P, triangulate(faces), W, uv[triangulate(uvs)])
        return p, P

    def skin(self, boots, ankle, gk):
        for h in HAIRS[1:]:
            self.proxy(f'hair:{h}', f'hair/{h}/{h}.mhclo')
        def pick():
            f = self.fields(self.V, self.W)
            margin = 0.03
            covered = (f['jersey'] > margin) | (f['shorts'] > margin) | (f['socks'] > margin) | (self.V[:, 1] < ankle + 0.01)
            covered &= ~((f['jersey'] > margin) & (self.V[:, 1] > self.J['neck'][1] - 0.02))
            fore, L = self.limb(self.V, 'forearm', 'hand')
            hand = self.W[:, [i for i, n in enumerate(NAMES) if n.startswith(('hand', 'finger'))]].sum(1) > 0.5
            gloved = (hand | ((f['arm'] > 0.5) & (fore > L * 0.8))) if gk else np.zeros(len(self.V), bool)
            body = [(q, u) for q, u, g in self.faces if g == 'body']
            uv = self.uv.copy()
            uv[:, 1] = 1 - uv[:, 1]
            keep = [(q, u) for q, u in body if not covered[q].all() and not gloved[q].all()]
            fx, fy, fw, fh = FACE
            head = [all(uv[k, 0] > fx and fy < uv[k, 1] < fy + fh for k in u) for _, u in keep]
            g = [(q, u) for q, u in body if gloved[q].all()]
            cuff = ramp(L * 0.95, L * 0.8, fore) * (~hand)
            return (triangulate([q for (q, _), h in zip(keep, head) if h]), uv[triangulate([u for (_, u), h in zip(keep, head) if h])],
                    triangulate([q for (q, _), h in zip(keep, head) if not h]), uv[triangulate([u for (_, u), h in zip(keep, head) if not h])],
                    (triangulate([q for q, _ in g]), uv[triangulate([u for _, u in g])], cuff) if gk else None)
        T1, U1, T2, U2, g = self.fixed('skin', pick)
        fx, fy, fw, fh = FACE
        # Contact shade where skin goes under cloth.
        f = self.fields(self.V, self.W)
        gap = np.maximum(np.maximum(f['jersey'], f['shorts']), f['socks'])
        shade = 1 - 0.55 * np.exp(-np.maximum(-gap, 0) / 0.03)
        self.part('face', self.V, T1, self.W, (U1 - [fx, fy]) / [fw, fh], np.ones(len(self.V)))
        self.part('skin', self.V, T2, self.W, U2, shade)
        if gk and not self.only_head:
            T, Tu, cuff = g
            P = relax(self.V, T, 2, 0.4)
            used = np.unique(T)
            N = normals(P, T)
            out = np.zeros(len(P))
            out[used] = 0.0068 + 0.007 * cuff[used]
            self.part('gloves', P + N * out[:, None], T, self.W, Tu)
        if not self.only_head:
            self.studs()

    def studs(self):
        """Ten studs under each boot, on the bones that carry them."""
        boots = next(p for p in self.parts if p['name'] == 'boots')['P']
        P, T, W = [], [], []
        for s, sg in (('L', 1), ('R', -1)):
            B = boots[boots[:, 0] * sg > 0]
            z0, z1 = B[:, 2].min(), B[:, 2].max()
            L = z1 - z0
            for u, side in [(0.87, -0.35), (0.87, 0.3), (0.74, -0.62), (0.74, 0.02), (0.74, 0.62), (0.6, -0.55), (0.6, 0.5), (0.2, -0.5), (0.2, 0.5), (0.09, 0.0)]:
                z = z0 + u * L
                near = B[(abs(B[:, 2] - z) < 0.022)]
                low = near[near[:, 1] < near[:, 1].min() + 0.012]
                cx, hw = (low[:, 0].min() + low[:, 0].max()) / 2, (low[:, 0].max() - low[:, 0].min()) / 2
                c = np.array([cx + side * hw * 0.8, near[:, 1].min() + 0.0015, z])
                n = len(P)
                for r, y in ((0.0075, 0), (0.0045, -0.0125)):
                    for q in range(6):
                        a = q * np.pi / 3
                        P.append(c + [r * np.cos(a), y, r * np.sin(a)])
                P.append(c + [0, -0.0125, 0])
                for q in range(6):
                    r = (q + 1) % 6
                    T += [(n + q, n + r, n + 6 + q), (n + r, n + 6 + r, n + 6 + q), (n + 6 + q, n + 6 + r, n + 12)]
                w = np.zeros(len(NAMES))
                w[NAMES.index(f'toe.{s}' if u > 0.7 else f'foot.{s}')] = 1
                W += [w] * 13
        P, T, W = np.array(P), np.array(T), np.array(W)
        self.part('studs', P, T, W, np.full((len(T), 3, 2), 0.5))


PROXIES = {}


def occlusion(P, N, T):
    """How much of the sky above each vertex is blocked by the body itself, from a coarse solid."""
    cell = 0.016
    lo = P.min(0) - 0.4
    size = np.ceil((P.max(0) + 0.4 - lo) / cell).astype(int)
    solid = np.zeros(size, bool)
    tri = P[T]
    for a, b in [(x / 6, y / 6) for x in range(7) for y in range(7 - x)]:
        q = tri[:, 0] * (1 - a - b) + tri[:, 1] * a + tri[:, 2] * b
        solid[tuple(((q - lo) / cell).astype(int).T)] = True
    k = np.arange(48) + 0.5
    ph, th = np.arccos(1 - 2 * k / 48), np.pi * (1 + 5 ** 0.5) * k
    D = np.stack([np.cos(th) * np.sin(ph), np.cos(ph), np.sin(th) * np.sin(ph)], 1)
    total, seen = np.zeros(len(P)), np.zeros(len(P))
    for d in D:
        w = np.maximum(N @ d, 0) * (0.55 + 0.45 * d[1])
        open_ = np.ones(len(P), bool)
        for r in np.linspace(0.035, 0.34, 14):
            c = ((P + N * 0.022 + d * r - lo) / cell).astype(int)
            open_ &= ~solid[tuple(c.T)]
        total += w
        seen += w * open_
    return np.clip(seen / np.maximum(total, 1e-6), 0, 1)


ROUGH = dict(jersey=0.86, shorts=0.84, socks=0.94, boots=0.36, hair=0.62, eyes=0.12, brows=0.8, face=0.52, skin=0.56, gloves=0.8, studs=0.35)


JOB = {}


def follow(job):
    s = JOB['make'](*job)
    s.ref = None
    return s


def family(name, base, uv, faces, rig, W, work):
    gk = name == 'keeper'
    specs = SHAPES[name]
    names = list(specs)
    ref_name = names[0 if gk else 2]
    ref = Shape(specs[ref_name], base, uv, faces, rig, W, gk)
    JOB.update(make=lambda n, f: Shape(specs[n], base, uv, faces, rig, W, gk, ref, f))
    with mp.get_context('fork').Pool(2) as pool:
        made = pool.map(follow, [(n, None) for n in names if n != ref_name] + [(ref_name, f) for f in FACES], chunksize=1)
    others = iter(made)
    shapes = [ref if n == ref_name else next(others) for n in names]
    heads = list(others)
    ground = [min(p['P'][:, 1].min() for p in s.parts if p['name'] == 'boots') for s in shapes]
    head = dict(name=name, sheet=SHEET, face=FACE, jerseyBox=None, hairs=HAIRS, ref=ref_name, parts=[], shapes=[], bones=[dict(name=n, parent=NAMES.index(p) if p else -1) for n, p, _ in BONES], faces=len(FACES), arrays={})
    b = ref.jersey_box
    g0 = ground[names.index(ref_name)]
    head['jerseyBox'] = [b[0], b[1] - g0, b[2] - g0]
    for n, s, g in zip(names, shapes, ground):
        sh = np.array([0, -g, 0])
        head['shapes'].append(dict(name=n, height=specs[n]['height'], joints=[[round(float(x), 5) for x in s.J[j] + sh] for j in NAMES],
                                   toeTip={k: [round(float(x), 5) for x in s.toe_tip[k] + sh] for k in SIDES}, fingerTip={k: [round(float(x), 5) for x in s.finger_tip[k] + sh] for k in SIDES}))
    # Everything in one vertex list; parts are ranges of triangles.
    order = {p['name']: i for i, p in enumerate(ref.parts)}
    V, I = 0, 0
    cat = {k: [] for k in ('uv', 'joints', 'weights', 'weld', 'aux', 'index')}
    pos = [[] for _ in names]
    fac = [[] for _ in FACES]
    raw_off = 0
    P_all, T_all, spans = [], [], []
    for p in ref.parts:
        nm = p['name']
        cell = SHEET['hair' if nm.startswith('hair') else nm]
        n = len(p['P'])
        cat['uv'].append(np.array(cell[:2]) + (0.006 + np.clip(p['uv'], 0, 1) * 0.988) * np.array(cell[2:]))
        o = np.argsort(-p['W'], axis=1)[:, :4]
        w = np.take_along_axis(p['W'], o, 1)
        w /= np.maximum(w.sum(1, keepdims=True), 1e-9)
        wi = np.round(w * 255).astype(int)
        wi[:, 0] += 255 - wi.sum(1)
        o[wi == 0] = 0
        cat['joints'].append(o)
        cat['weights'].append(wi)
        # First vertex of each welded group, numbered over the whole body.
        _, first, inv = np.unique(p['weld'], return_index=True, return_inverse=True)
        cat['weld'].append(first[inv.reshape(-1)] + V)
        cat['index'].append(p['T'] + V)
        head['parts'].append(dict(name=nm, start=I, count=len(p['T']), first=V, vertices=n))
        for i, s in enumerate(shapes):
            pos[i].append(s.parts[order[nm]]['P'] - [0, ground[i], 0])
        for i, s in enumerate(heads):
            q = next((x for x in s.parts if x['name'] == nm), None)
            fac[i].append(q['P'] - p['P'] if q is not None else np.zeros((n, 3)))
        V += n
        I += len(p['T'])
    ref_i = names.index(ref_name)
    R = np.concatenate(pos[ref_i])
    index = np.concatenate(cat['index'])
    weld = np.concatenate(cat['weld'])
    N = normals(R, weld[index])[weld]
    first_hair = np.ones(len(index), bool)
    for p in head['parts']:
        if p['name'].startswith('hair:'):
            first_hair[p['start']:p['start'] + p['count']] = False
    ao = occlusion(R, N, index[first_hair])
    aux = np.zeros((V, 4))
    hip, chest = ref.J['hips'][1] - g0, ref.J['chest'][1] - g0
    for p, q in zip(head['parts'], ref.parts):
        r = slice(p['first'], p['first'] + p['vertices'])
        nm = p['name'].split(':')[0]
        a = np.clip(ao[r] * 1.25, 0.25, 1) if nm not in ('eyes', 'brows') else np.clip(ao[r] + 0.35, 0, 1)
        aux[r, 0] = a * (q['shade'] if q['shade'] is not None else 1)
        y = R[r, 1]
        arm = q['W'][:, [NAMES.index(f'{x}.{s}') for x in ('upperarm', 'forearm', 'twist') for s in SIDES]].sum(1)
        if nm == 'jersey':
            t, L = ref.limb(R[r] + [0, g0, 0], 'upperarm', 'forearm')
            aux[r, 1] = np.where(arm > 0.5, 0.45 * ramp(0.02, L * 0.75, t) * (0.25 if gk else 1), ramp(chest + 0.06, hip - 0.04, y))
        elif nm == 'shorts':
            aux[r, 1] = 0.8 * ramp(hip - 0.02, hip - 0.32, y)
        aux[r, 2] = ROUGH[nm]
        aux[r, 3] = 1 if nm in ('face', 'skin') else 0.5 if nm in ('jersey', 'shorts', 'socks', 'gloves') else 0.25 if nm == 'hair' else 0
    os.makedirs(work, exist_ok=True)
    out = {}
    with open(f'{work}/{name}.bin', 'wb') as f:
        def put(k, a, t):
            out[k] = [f.tell(), int(np.prod(a.shape))]
            f.write(a.astype(t).tobytes())
            f.write(b'\0' * (-f.tell() % 4))
        put('uv', np.concatenate(cat['uv']), '<f4')
        put('joints', np.concatenate(cat['joints']), 'u1')
        put('weights', np.concatenate(cat['weights']), 'u1')
        put('aux', np.round(np.clip(aux, 0, 1) * 255), 'u1')
        put('weld', weld, '<u4')
        put('index', index, '<u4')
        put('normal', N, '<f4')
        for i, n in enumerate(names):
            put(f'shape{i}', np.concatenate(pos[i]), '<f4')
        for i in range(len(FACES)):
            put(f'face{i}', np.concatenate(fac[i]), '<f4')
    head['arrays'] = out
    head['vertices'] = V
    json.dump(head, open(f'{work}/{name}.json', 'w'))
    print(name, V, 'vertices', len(index), 'triangles;', ', '.join(f"{p['name']} {p['count']}" for p in head['parts']))
    if not gk:
        masks(ref, uv, faces)


def masks(ref, uv, faces):
    """Where stubble grows, where hair is cropped to the scalp and where tape goes round a wrist, in the skin's own layout."""
    S = 1024
    V, J = ref.V, ref.J
    r = ref.rig
    eye, chin = J['eye.L'], r.tail(V, 'jaw')
    lip0, lip1 = r.head(V, 'oris05'), r.head(V, 'oris01')
    mouth = (lip0 + lip1) / 2
    nose = eye[1] - (eye[1] - mouth[1]) * 0.62
    head = J['head']
    x, y, z = V.T
    lips = np.exp(-((x / 0.027) ** 2 + ((y - mouth[1]) / 0.0115) ** 2) * 0.9)
    beard = ramp(nose + 0.004, nose - 0.006, y) * ramp(head[2] + 0.002, head[2] + 0.03, z) * ramp(chin[1] - 0.05, chin[1] - 0.012, y)
    cheek = ramp(0.0, 1.0, (y - mouth[1]) / (eye[1] - mouth[1]) * 1.6 - np.clip((0.062 - abs(x)) / 0.05, 0, 1) * -0.4)
    beard *= 1 - 0.85 * cheek * (abs(x) > 0.02)
    beard *= 1 - np.clip(lips * 1.25, 0, 1)
    hair = next(p for p in ref.parts if p['name'].startswith('hair'))['raw'][0]
    scalp = np.zeros(len(V))
    up = np.flatnonzero(y > eye[1] - 0.09)
    d = np.array([np.sqrt(((hair - V[i]) ** 2).sum(1).min()) for i in up])
    ear = head[2] + 0.012
    line = np.where(z < ear - 0.012, eye[1] - 0.075, eye[1] - 0.03 + 0.092 * ramp(ear, ear + 0.055, z))
    scalp[up] = ramp(0.035, 0.02, d) * ramp(line[up] - 0.004, line[up] + 0.012, y[up])
    t, L = ref.limb(V, 'forearm', 'hand')
    arm = ref.fields(V, ref.W)['arm']
    tape = ((arm > 0.5) & (t > L * 0.84) & (t < L * 0.985)).astype(float)
    im = [Image.new('L', (S, S)) for _ in range(3)]
    dr = [ImageDraw.Draw(i) for i in im]
    for f, u, g in faces:
        if g != 'body':
            continue
        pts = [(uv[k][0] * S, (1 - uv[k][1]) * S) for k in u]
        for k, m in enumerate((beard, scalp, tape)):
            v = m[f].mean()
            if v > 0.02:
                dr[k].polygon(pts, fill=int(255 * min(1, v)))
    out = Image.merge('RGB', [im[0].filter(ImageFilter.GaussianBlur(5)), im[1].filter(ImageFilter.GaussianBlur(6)), im[2].filter(ImageFilter.GaussianBlur(1))])
    out.save(f'{OUT}/skin_masks.webp', quality=82, method=6)


def pictures():
    def save(src, dst, size, mode='RGB', q=86):
        im = Image.open(src).convert(mode)
        if max(im.size) > size:
            im = im.resize((size, size * im.size[1] // im.size[0]), Image.LANCZOS)
        im.save(f'{OUT}/{dst}', quality=q, method=6)
    for h in HAIRS:
        n = 'afro' if h == 'afro01' else h
        save(f'{PACK}/hair/{h}/{n}_diffuse.png', f'crop_{h}.webp', 512, 'RGBA')


def main():
    work = sys.argv[1]
    link = f'{PACK}/../mh_eyes'
    if not os.path.exists(link):
        os.symlink(f'{DATA}/eyes/high-poly', link)
    V, uv, faces = load_obj(f'{DATA}/3dobjs/base.obj')
    rig = Rig()
    W = np.zeros((len(V), len(NAMES)))
    for b, pairs in rig.weights.items():
        g = b
        while g not in ALIAS and Character.game_bone(g) is None:
            g = rig.bones[g]['parent']
        j = NAMES.index(ALIAS.get(g) or Character.game_bone(g))
        np.add.at(W, (np.array([p[0] for p in pairs], int), j), np.array([p[1] for p in pairs]))
    W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
    jobs = [mp.get_context('fork').Process(target=family, args=(n, V, uv, faces, rig, W, work)) for n in SHAPES]
    jobs.append(mp.get_context('fork').Process(target=pictures))
    [j.start() for j in jobs]
    [j.join() for j in jobs]
    sys.exit(any(j.exitcode for j in jobs))


if __name__ == '__main__':
    main()
