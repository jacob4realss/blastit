"""Readers for the CC0 MakeHuman data files (base mesh, targets, rig, fitted clothing)."""
import json
import os
import numpy as np

DATA = os.environ.get('MAKEHUMAN_DATA', '/home/user/makehumancommunity/makehuman/makehuman/data')
PACK = os.environ.get('MAKEHUMAN_PACK', '/home/user/assets-src/mh')


def load_obj(path):
    """Returns verts, uvs and faces as (vertex ids, uv ids, group name)."""
    v, vt, faces, group = [], [], [], ''
    with open(path) as f:
        for line in f:
            p = line.split()
            if not p:
                continue
            if p[0] == 'v':
                v.append([float(x) for x in p[1:4]])
            elif p[0] == 'vt':
                vt.append([float(x) for x in p[1:3]])
            elif p[0] == 'g':
                group = p[1] if len(p) > 1 else ''
            elif p[0] == 'f':
                q = [t.split('/') for t in p[1:]]
                faces.append(([int(t[0]) - 1 for t in q], [int(t[1]) - 1 if len(t) > 1 and t[1] else 0 for t in q], group))
    return np.array(v), np.array(vt) if vt else np.zeros((1, 2)), faces


def apply_target(verts, name, weight):
    if weight == 0:
        return
    with open(f'{DATA}/targets/{name}.target') as f:
        rows = [l.split() for l in f if l.strip() and not l.startswith('#')]
    if not rows:
        return
    idx = np.array([int(r[0]) for r in rows])
    verts[idx] += weight * np.array([[float(x) for x in r[1:4]] for r in rows])


class Rig:
    def __init__(self):
        sk = json.load(open(f'{DATA}/rigs/default.mhskel'))
        self.bones, self.joints = sk['bones'], sk['joints']
        self.weights = json.load(open(f'{DATA}/rigs/default_weights.mhw'))['weights']

    def head(self, verts, bone):
        return verts[self.joints[self.bones[bone]['head']]].mean(0)

    def tail(self, verts, bone):
        return verts[self.joints[self.bones[bone]['tail']]].mean(0)


class Proxy:
    """A .mhclo mesh whose vertices are expressed relative to base-mesh triangles."""

    def __init__(self, path):
        d = os.path.dirname(path)
        self.scale, self.delete = {}, []
        idx, w, off, mode = [], [], [], None
        for line in open(path):
            p = line.split()
            if not p or p[0].startswith('#'):
                continue
            if p[0] in ('x_scale', 'y_scale', 'z_scale'):
                self.scale[p[0][0]] = (int(p[1]), int(p[2]), float(p[3]))
            elif p[0] == 'obj_file':
                obj = p[1]
            elif p[0] == 'verts':
                mode = 'verts'
            elif p[0] == 'delete_verts':
                mode = 'delete'
            elif mode == 'verts' and (p[0].isdigit()):
                if len(p) == 1:
                    idx.append([int(p[0])] * 3); w.append([1, 0, 0]); off.append([0, 0, 0])
                else:
                    idx.append([int(x) for x in p[:3]]); w.append([float(x) for x in p[3:6]])
                    off.append([float(x) for x in p[6:9]] if len(p) >= 9 else [0, 0, 0])
            elif mode == 'delete' and p[0].isdigit():
                toks, i = p, 0
                while i < len(toks):
                    if i + 2 < len(toks) and toks[i + 1] == '-':
                        self.delete += range(int(toks[i]), int(toks[i + 2]) + 1); i += 3
                    else:
                        if toks[i].isdigit():
                            self.delete.append(int(toks[i]))
                        i += 1
        self.idx, self.w, self.off = np.array(idx), np.array(w, float), np.array(off, float)
        _, self.uv, self.faces = load_obj(f'{d}/{obj}')

    def fit(self, base):
        s = np.ones(3)
        for k, axis in enumerate('xyz'):
            if axis in self.scale:
                a, b, den = self.scale[axis]
                s[k] = abs(base[a][k] - base[b][k]) / den
        return (base[self.idx] * self.w[:, :, None]).sum(1) + self.off * s

    def skin(self, W):
        """Interpolate base-mesh skin weights through the fitting triangles."""
        return (W[self.idx] * np.abs(self.w)[:, :, None]).sum(1)
