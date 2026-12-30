"""One recorded take, measured: trunk, head, hands and feet per frame in the game's own terms."""
import numpy as np
from bvh import Bvh, euler_yxz, rot_y

CMU_UNIT = 0.0254 / 0.45
SIDES = ('L', 'R')


def smooth(v, sigma):
    """Gaussian smoothing along time, edges held."""
    if sigma <= 0:
        return v
    r = int(np.ceil(sigma * 3))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2); k /= k.sum()
    p = np.concatenate([np.repeat(v[:1], r, 0), v, np.repeat(v[-1:], r, 0)])
    return np.apply_along_axis(lambda c: np.convolve(c, k, 'valid'), 0, p)


def unwrap(a):
    return np.unwrap(a, axis=0)


class Take:
    def __init__(self, path, fps=60, span=None):
        cmu = 'cmu' in path
        b = Bvh(path, CMU_UNIT if cmu else 0.01)
        step = max(1, round(1 / b.dt / fps))
        first = 1 if cmu else 0
        rest = b.R[0].transpose(0, 2, 1) if cmu else np.tile(np.eye(3), (len(b.names), 1, 1))
        self.fps = 1 / (b.dt * step)
        sel = slice(first, None, step)
        P = smooth(b.P[first:], 1.2 if cmu else 0.6)[::step]
        R = (b.R @ rest)[sel]
        if span:
            a, z = (int(s * self.fps) for s in span)
            P, R = P[a:z], R[a:z]
        J = lambda *n: b.joint(*n)
        side = lambda s, a, c: J(('Left' if s == 'L' else 'Right') + a, ('Left' if s == 'L' else 'Right') + c)
        self.n = len(P)
        thigh = {s: side(s, 'UpLeg', 'Hip') for s in SIDES}
        knee = {s: J(*(('LeftLeg', 'LeftKnee') if s == 'L' else ('RightLeg', 'RightKnee'))) for s in SIDES}
        ankle = {s: side(s, 'Foot', 'Ankle') for s in SIDES}
        toe = {s: side(s, 'ToeBase', 'Toe') for s in SIDES}
        shoulder = {s: side(s, 'Arm', 'Shoulder') if cmu else J(('Left' if s == 'L' else 'Right') + 'Shoulder') for s in SIDES}
        elbow = {s: side(s, 'ForeArm', 'Elbow') for s in SIDES}
        wrist = {s: side(s, 'Hand', 'Wrist') for s in SIDES}
        chest = J('Spine1') if cmu else J('Chest4')
        d = lambda a, c: np.linalg.norm(b.offset[c])
        self.leg = np.mean([d(0, knee[s]) + d(0, ankle[s]) for s in SIDES])
        self.arm = np.mean([d(0, elbow[s]) + d(0, wrist[s]) for s in SIDES])
        self.hip = (P[:, thigh['L']] + P[:, thigh['R']]) / 2
        self.toe = {s: P[:, toe[s]] for s in SIDES}
        self.ankle = {s: P[:, ankle[s]] for s in SIDES}
        # Flat height of each joint: the low plateau it returns to whenever the foot is down.
        self.floor = {s: np.percentile(self.toe[s][:, 1], 6) for s in SIDES}
        self.pelvis = R[:, 0]
        self.chest = R[:, chest]
        self.head = R[:, J('Head')]
        self.footR = {s: R[:, ankle[s]] for s in SIDES}
        self.toeR = {s: R[:, toe[s]] for s in SIDES}
        self.sh = {s: P[:, shoulder[s]] for s in SIDES}
        self.el = {s: P[:, elbow[s]] for s in SIDES}
        self.wr = {s: P[:, wrist[s]] for s in SIDES}
        fwd = self.pelvis[:, :, 2] + self.chest[:, :, 2]
        self.face = unwrap(np.arctan2(fwd[:, 0], fwd[:, 2]))
        self.vel = np.gradient(smooth(self.hip, 0.08 * self.fps), axis=0) * self.fps
        self.speed = np.hypot(self.vel[:, 0], self.vel[:, 2])
        self.contacts()

    def mirror(self):
        """The same movement by somebody left-handed: left and right swapped, x negated."""
        import copy
        o = copy.copy(self)
        F = np.diag([-1.0, 1, 1])
        p = lambda v: v * [-1, 1, 1]
        r = lambda m: F @ m @ F
        o.hip, o.vel, o.face = p(self.hip), p(self.vel), -self.face
        o.pelvis, o.chest, o.head = r(self.pelvis), r(self.chest), r(self.head)
        for k in ('toe', 'ankle', 'sh', 'el', 'wr'):
            v = getattr(self, k)
            setattr(o, k, {'L': p(v['R']), 'R': p(v['L'])})
        for k in ('footR', 'toeR'):
            v = getattr(self, k)
            setattr(o, k, {'L': r(v['R']), 'R': r(v['L'])})
        for k in ('floor', 'down', 'strikes', 'ankleFlat', 'footFlat'):
            v = getattr(self, k)
            setattr(o, k, {'L': v['R'], 'R': v['L']})
        return o

    def contacts(self):
        self.down = {}
        for s in SIDES:
            v = np.linalg.norm(np.gradient(self.toe[s], axis=0) * self.fps, axis=1)
            h = self.toe[s][:, 1] - self.floor[s]
            c = (v < np.maximum(0.55, 0.3 * self.speed)) & (h < 0.055)
            # Close gaps and drop blips shorter than 50 ms.
            k = max(1, int(0.05 * self.fps))
            for val in (False, True):
                e = np.flatnonzero(np.diff(np.concatenate([[not val], c == val, [not val]]).astype(int) if False else np.concatenate([[0], (c == val).astype(int), [0]])))
                for a, z in zip(e[::2], e[1::2]):
                    if z - a <= k and a > 0 and z < len(c):
                        c[a:z] = not val
            self.down[s] = c
        # What a flat foot looks like on this person: ankle height, and the pitch the recorder calls level.
        self.ankleFlat, self.footFlat = {}, {}
        for s in SIDES:
            v = np.linalg.norm(np.gradient(self.ankle[s], axis=0) * self.fps, axis=1)
            still = self.down[s] & (v < max(0.25, np.percentile(v[self.down[s]], 25) if self.down[s].any() else 0.25))
            use = still if still.sum() > 3 else self.down[s] if self.down[s].any() else np.ones(self.n, bool)
            self.ankleFlat[s] = float(np.median(self.ankle[s][use, 1]))
            self.footFlat[s] = float(np.median(euler_yxz(self.footR[s][use])[:, 0]))
        self.strikes = {s: np.flatnonzero(np.diff(self.down[s].astype(int)) == 1) + 1 for s in SIDES}

    def channels(self, origin, yaw):
        """Everything relative to a point on the ground (n x 2: x, z) and a heading per frame."""
        n = self.n
        Ry = rot_y(-yaw)
        o = np.stack([origin[:, 0], np.zeros(n), origin[:, 1]], -1)
        loc = lambda p: np.einsum('nij,nj->ni', Ry, p - o)
        out = {}
        hip = loc(self.hip)
        flat = (self.ankleFlat['L'] + self.ankleFlat['R']) / 2
        hip[:, 1] -= flat
        out['pelvis'] = hip / self.leg
        pel = Ry @ self.pelvis
        out['pelvisR'] = euler_yxz(pel)
        sp = self.pelvis.transpose(0, 2, 1) @ self.chest
        out['spine'] = euler_yxz(sp) * [1, 1, -1]
        out['head'] = euler_yxz(self.chest.transpose(0, 2, 1) @ self.head) * [1, 1, -1]
        chestT = self.chest.transpose(0, 2, 1)
        for s in SIDES:
            m = 1 if s == 'L' else -1
            a = loc(self.ankle[s])
            a[:, 1] -= self.ankleFlat[s]
            out['foot' + s] = a / self.leg
            out['footR' + s] = euler_yxz(Ry @ self.footR[s]) - [self.footFlat[s], 0, 0]
            out['toe' + s] = euler_yxz(self.footR[s].transpose(0, 2, 1) @ self.toeR[s])[:, :1]
            h = np.einsum('nij,nj->ni', chestT, self.wr[s] - self.sh[s]) / self.arm
            e = np.einsum('nij,nj->ni', chestT, self.el[s] - self.sh[s]) / self.arm
            along = (h * e).sum(1, keepdims=True) / np.maximum((h * h).sum(1, keepdims=True), 1e-6)
            p = e - h * along
            p /= np.maximum(np.linalg.norm(p, axis=1, keepdims=True), 1e-6)
            out['hand' + s] = h * [m, 1, 1]
            out['elbow' + s] = p * [m, 1, 1]
        return out
