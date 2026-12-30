"""Reads BVH motion capture and expresses it in body proportions, so that one take fits any skeleton.

Everything ends up in the units of src/animation/bodyPose.ts: feet as ankle targets in leg lengths, hands as
targets in arm lengths seen from the chest, trunk and head as rotations. Metres and seconds; y up; the person
faces +z with the left side at +x, exactly like the game's characters.
"""
import numpy as np


def quat_mul(a, b):
    ax, ay, az, aw = np.moveaxis(a, -1, 0)
    bx, by, bz, bw = np.moveaxis(b, -1, 0)
    return np.stack([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz], -1)


def mat_quat(m):
    """Rotation matrices to quaternions x, y, z, w, with a continuous sign along the first axis."""
    m = np.asarray(m)
    t = np.stack([1 + m[..., 0, 0] - m[..., 1, 1] - m[..., 2, 2], 1 - m[..., 0, 0] + m[..., 1, 1] - m[..., 2, 2], 1 - m[..., 0, 0] - m[..., 1, 1] + m[..., 2, 2], 1 + m[..., 0, 0] + m[..., 1, 1] + m[..., 2, 2]], -1)
    q = np.zeros(t.shape)
    k = t.argmax(-1)
    s = np.sqrt(np.maximum(np.take_along_axis(t, k[..., None], -1)[..., 0], 1e-12)) * 2
    a = m[..., 2, 1] - m[..., 1, 2]
    b = m[..., 0, 2] - m[..., 2, 0]
    c = m[..., 1, 0] - m[..., 0, 1]
    d = m[..., 0, 1] + m[..., 1, 0]
    e = m[..., 0, 2] + m[..., 2, 0]
    f = m[..., 1, 2] + m[..., 2, 1]
    for i, v in enumerate(((s / 4, d / s, e / s, a / s), (d / s, s / 4, f / s, b / s), (e / s, f / s, s / 4, c / s), (a / s, b / s, c / s, s / 4))):
        w = k == i
        q[w] = np.stack(v, -1)[w]
    if q.ndim > 1:
        flip = np.cumprod(np.concatenate([[1.0], np.where((q[1:] * q[:-1]).sum(-1) < 0, -1.0, 1.0)]))
        q *= flip.reshape((-1,) + (1,) * (q.ndim - 1))
    return q


def euler_yxz(m):
    """x, y, z of a rotation written as Ry * Rx * Rz, the order the game uses."""
    x = np.arcsin(np.clip(-m[..., 1, 2], -1, 1))
    return np.stack([x, np.arctan2(m[..., 0, 2], m[..., 2, 2]), np.arctan2(m[..., 1, 0], m[..., 1, 1])], -1)


def rot_y(a):
    c, s = np.cos(a), np.sin(a)
    o, z = np.ones_like(c), np.zeros_like(c)
    return np.stack([np.stack([c, z, s], -1), np.stack([z, o, z], -1), np.stack([-s, z, c], -1)], -2)


class Bvh:
    def __init__(self, path, unit):
        names, parent, offset, chans, stack, self.dt = [], [], [], [], [], 1 / 120
        with open(path) as f:
            lines = iter(f.read().split('\n'))
        end = False
        for line in lines:
            p = line.split()
            if not p:
                continue
            if p[0] in ('ROOT', 'JOINT'):
                names.append(p[1]); parent.append(stack[-1] if stack else -1); chans.append([]); offset.append(None)
            elif p[0] == 'End':
                end = True
                names.append(names[stack[-1]] + '_end'); parent.append(stack[-1]); chans.append([]); offset.append(None)
            elif p[0] == '{':
                stack.append(len(names) - 1)
            elif p[0] == '}':
                stack.pop()
            elif p[0] == 'OFFSET':
                offset[stack[-1]] = [float(x) for x in p[1:4]]
            elif p[0] == 'CHANNELS':
                chans[stack[-1]] = p[2:]
            elif p[0] == 'Frame':
                self.dt = float(p[2])
                break
        data = np.array([[float(x) for x in l.split()] for l in lines if l.strip()])
        self.names, self.parent, self.offset = names, parent, np.array(offset) * unit
        n = len(data)
        self.R = np.zeros((n, len(names), 3, 3))
        self.P = np.zeros((n, len(names), 3))
        at = 0
        for j, c in enumerate(chans):
            local = np.tile(np.eye(3), (n, 1, 1))
            pos = np.tile(self.offset[j], (n, 1))
            for ch in c:
                v = data[:, at]; at += 1
                if ch.endswith('position'):
                    k = 'XYZ'.index(ch[0])
                    pos[:, k] = v * unit + (0 if parent[j] < 0 else self.offset[j][k])
                else:
                    a = np.radians(v); co, si = np.cos(a), np.sin(a); m = np.tile(np.eye(3), (n, 1, 1))
                    i, k = {'X': (1, 2), 'Y': (2, 0), 'Z': (0, 1)}[ch[0]]
                    m[:, i, i] = m[:, k, k] = co; m[:, i, k] = -si; m[:, k, i] = si
                    local = local @ m
            if parent[j] < 0:
                self.R[:, j], self.P[:, j] = local, pos
            else:
                q = parent[j]
                self.R[:, j] = self.R[:, q] @ local
                self.P[:, j] = self.P[:, q] + (self.R[:, q] @ pos[:, :, None])[:, :, 0]

    def joint(self, *names):
        for n in names:
            if n in self.names:
                return self.names.index(n)
        raise KeyError(names)
