"""Scores the one shared 3D pose per activity on other window shapes and fit margins.

  python3 pose_windows.py EVIDENCE_DIR [--ref 'tablet 800x1280'] [--only panel] [--json]

EVIDENCE_DIR holds harness/ (cam.py, score.py, data/) and judge/final.py. The pose rule is final.py's
scores summed over the frames of a window; the reference pose is the one picked on the reference
phone window with the end-marker margin. Each other window is scored twice: with the reference pose
and with the pose the same rule picks for that window."""
import sys, math, json
S = sys.argv[1]; sys.path[:0] = [S + '/harness', S + '/judge']
import numpy as np
import cam as C, final as F
from cam import Activity, Frame, fit, metrics, RING
from score import ids

PEEK, HALF_VISIBLE, HEADER_BAR, COLUMN, CARD_H = 150., .35, 56., 64., 240.
CARD_TOP, CARD_FOOT, CARD_SIDE = 52., 78., 12.
PANEL_MIN_W, PANEL_MIN_H, PANEL_LO, PANEL_HI, PANEL_SHARE = 600., 480., 360., 400., .4

class MFrame(Frame):
    """A frame whose fit keeps `margin` dp inside the clear rectangle, giving way so a third of each side stays."""
    def __init__(s, name, w, h, clear, margin):
        Frame.__init__(s, name, w, h, clear, None, []); s.margin = margin
    def rect(s, margin=None):
        l, t, r, b = s.clear; mx = min(s.margin, (r - l) / 3); my = min(s.margin, (b - t) / 3)
        return l + mx, t + my, r - mx, b - my

def window(w, h, top, bottom, margin, large_text=False):
    """-> [(frame, weight)]: the card, then the page at Half and Peek, or beside the side panel where the window has one."""
    card = MFrame('card', w, CARD_H, (CARD_SIDE, 0. if large_text else CARD_TOP, w - CARD_SIDE, CARD_H - (0. if large_text else CARD_FOOT)), RING)
    head = top + HEADER_BAR
    if w >= PANEL_MIN_W and h >= PANEL_MIN_H:
        panel = round(min(max(w * PANEL_SHARE, PANEL_LO), PANEL_HI))
        return [(card, 1.), (MFrame('panel', w, h, (panel, head, w - COLUMN, h), margin), 2.)]
    return [(card, 1.), (MFrame('mid', w, h, (0., head, w - COLUMN, h * HALF_VISIBLE), margin), 1.),
            (MFrame('low', w, h, (0., head, w - COLUMN, h - PEEK - bottom), margin), 1.)]

WINDOWS = {  # name: width, height, top inset, bottom inset, dp
    'phone 411x905': (1440 / 3.5, 3168 / 3.5, 45.71, 16.2),
    'narrow 360x640': (360., 640., 24., 0.),
    'narrow 320x568': (320., 568., 20., 0.),
    'unfolded 707x823': (707., 823., 32., 16.),
    'tablet 800x1280': (800., 1280., 24., 0.),
    'tablet 1280x800': (1280., 800., 24., 0.),
}
B, P = list(F.BEARINGS), list(F.PITCHES)

class Act:
    def __init__(s, aid):
        s.a = Activity(aid); s.g = F.Grid(s.a)
        s.p = s.a.pts[np.round(np.linspace(0, len(s.a.pts) - 1, F.N)).astype(int)].copy(); s.p[:, 2] = s.g.ground(s.p[:, 0], s.p[:, 1])
    def table(s, frames):
        return sum(wt * F.scores(s.a, s.g, s.p, f) for f, wt in frames)
    def seen(s, frame, pose):
        m = metrics(s.a, frame, fit(s.a, frame, *pose))
        return m['len_vis_dp'], m['visible'], m['lift_dp'] * max(0., m['updown'])

def best(J):
    i, j = np.unravel_index(J.argmax(), J.shape); return B[i], P[j]

def turn(a, b): return abs((a - b + 180) % 360 - 180)

if __name__ == '__main__':
    hilly = [a for a in ids('all') if F.earns_3d(Activity(a))]
    acts = {a: Act(a) for a in hilly}
    arg = lambda k, d: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else d
    REF = arg('--ref', 'phone 411x905'); only = arg('--only', '')
    ref = {a: best(acts[a].table(window(*WINDOWS[REF], RING))) for a in hilly}
    print('reference poses (%s, margin %.1f):' % (REF, RING), json.dumps({a: list(map(int, ref[a])) for a in hilly}))
    cases = [(n, v, m, False) for n, v in WINDOWS.items() for m in (RING, 24., 48.)] + [('phone 411x905 large text', WINDOWS['phone 411x905'], RING, True)]
    if only: cases = [c for c in cases if c[2] == RING and any(f.name == only for f, _ in window(*c[1], RING))]
    out = {}
    for name, v, m, big in cases:
        frames = window(*v, m, large_text=big); own = {}; loss = []
        for a in hilly:
            J = acts[a].table(frames); own[a] = best(J); loss.append(float(J.max() - J[B.index(ref[a][0]), P.index(ref[a][1])]))
        moved = [a for a in hilly if own[a] != ref[a]]; far = [a for a in hilly if turn(own[a][0], ref[a][0]) > 30]
        print(f"\n== {name}, margin {m:.1f}: best pose differs on {len(moved)} of {len(hilly)}, by more than 30 degrees on {len(far)}; score given up mean {np.mean(loss):.3f} worst {max(loss):.3f}")
        print('   ' + ' '.join(f"{a}:{own[a][0]}/{own[a][1]}" + ('' if own[a] == ref[a] else '*') for a in hilly))
        rows = {}
        for f, _ in frames:
            r = np.array([acts[a].seen(f, ref[a]) for a in hilly]); o = np.array([acts[a].seen(f, own[a]) for a in hilly])
            l, t, rr, b = f.clear; rc = f.rect()
            print(f"   {f.name:5} clear {rr - l:4.0f}x{b - t:4.0f} fit {rc[2] - rc[0]:4.0f}x{rc[3] - rc[1]:4.0f} | reference pose: line {r[:, 0].mean():5.0f} dp, least visible {r[:, 1].min():.2f} ({hilly[int(r[:, 1].argmin())]}), under .98 on {int((r[:, 1] < .98).sum())}, climb median {np.median(r[:, 2]):4.0f}"
                  f" | window's own pose: line {o[:, 0].mean():5.0f} dp, least visible {o[:, 1].min():.2f}, climb median {np.median(o[:, 2]):4.0f}")
            rows[f.name] = dict(clear=[rr - l, b - t], ref=r.tolist(), own=o.tolist())
        out[f'{name} m{m:.0f}'] = dict(own={a: list(map(int, own[a])) for a in hilly}, loss=loss, frames=rows)
    if '--json' in sys.argv: print('JSON', json.dumps(out))
