"""Two changes to the shared pose rule, scored on the reference phone window against the rule as written.

  python3 pose_variants.py EVIDENCE_DIR

ink   the score counts the distinct visible line (the area it covers at a 4 dp stroke, over 4), so two legs
      drawn over each other count once and a loop seen edge-on stops scoring as a long line.
grid  the elevation grid the pick reads is one or two zooms finer than the rule's 1 to 4 tiles.
Every pose is then checked on terrain two zooms finer than the harness's own (judge/fine.py)."""
import sys, math
S = sys.argv[1]; sys.path[:0] = [S + '/harness', S + '/judge']
import numpy as np
from PIL import Image, ImageDraw
import cam as C, final as F
from cam import Activity, fit, metrics, occluded, FRAMES
from score import ids
from fine import refine
B, P = list(F.BEARINGS), list(F.PITCHES); NAMES = ('card', 'mid', 'low')

def ink(xy, ok, clear, k=2):
    l, t, r, b = clear; im = Image.new('1', (int((r - l) * k), int((b - t) * k))); d = ImageDraw.Draw(im)
    for i in range(len(xy) - 1):
        if ok[i] and ok[i + 1]: d.line([((xy[i, 0] - l) * k, (xy[i, 1] - t) * k), ((xy[i + 1, 0] - l) * k, (xy[i + 1, 1] - t) * k)], fill=1, width=4 * k)
    return np.asarray(im).sum() / (4 * k * k)

def scores(act, g, Pt, frame, use_ink):
    """final.py scores, with the visible length optionally replaced by the distinct visible line."""
    cl = frame.clear; Sq = math.sqrt((cl[2] - cl[0]) * (cl[3] - cl[1])); alt = Pt[:, 2]; base = Pt.copy(); base[:, 2] = alt.min(); out = np.empty((len(B), len(P)))
    for i, b in enumerate(B):
        for j, p in enumerate(P):
            c = C.fit(act, frame, b, p, points=Pt, clear_ground=False); e = c.eye; ok = e[2] - float(g.ground(e[:1], e[1:2])[0]) >= .25 * (e[2] - alt.mean())
            h = F.hidden(g, e, Pt); v = 1 - h.mean()
            if v < F.FLOOR or not ok: out[i, j] = -50 + v - (not ok); continue
            q = c.project(Pt)[:, :2]
            seg = (ink(q, ~h, cl) if use_ink else np.hypot(*np.diff(q, axis=0).T)[~h[1:] & ~h[:-1]].sum()) / Sq
            l = (c.project(base)[:, 1] - q[:, 1])[~h]; ud = max(0., float(np.corrcoef(alt, -q[:, 1])[0, 1])) if np.ptp(alt) > 1e-6 else 0.
            out[i, j] = math.log(max(seg, 1e-6)) + F.W_LIFT * math.log(float(np.subtract(*np.quantile(l, [.95, .05]))) / Sq * ud + F.E0)
    return out

class Grid(F.Grid):
    """final.py's grid, `finer` zooms past its 1 to 4 tiles, read from the finer terrain."""
    def __init__(s, act, src_act, finer):
        lo, hi = act.full[:, :2].min(0), act.full[:, :2].max(0); m = F.MARGIN * float(np.hypot(*(hi - lo))); s.lo, s.hi = lo - m, hi + m; side = float((s.hi - s.lo).max())
        s.z = min(F.ZMAX + finer, int(math.floor(math.log2(act.k / side))) + finer); zf = int(round(math.log2(src_act.grids[0][1] / 256))); src = src_act.at_dem(s.z) if s.z < zf else src_act
        s.cell = act.k / (256 * 2 ** s.z); s.nx, s.ny = (int(v) for v in np.ceil((s.hi - s.lo) / s.cell) + 1)
        e, n = np.meshgrid(s.lo[0] + np.arange(s.nx) * s.cell, s.lo[1] + np.arange(s.ny) * s.cell); s.a = src.ground(e, n); s.top = float(s.a.max()); s.tiles = math.ceil(s.nx / 256) * math.ceil(s.ny / 256)

def pick(act, g, use_ink):
    Pt = act.pts[np.round(np.linspace(0, len(act.pts) - 1, F.N)).astype(int)].copy(); Pt[:, 2] = g.ground(Pt[:, 0], Pt[:, 1])
    J = sum(scores(act, g, Pt, FRAMES[f], use_ink) for f in NAMES); i, j = np.unravel_index(J.argmax(), J.shape); return B[i], P[j]

def seen(act, fa, f, pose):
    """line dp, distinct line dp, climb, unhidden on the harness terrain, unhidden on the finer terrain."""
    fr = FRAMES[f]; c = fit(act, fr, *pose); m = metrics(act, fr, c); Pt = act.pts; q = c.project(Pt)[:, :2]; h = occluded(act, c, Pt)
    cf = fit(fa, fr, *pose); return m['len_vis_dp'], ink(q, ~h, fr.clear), m['lift_dp'] * max(0., m['updown']), m['unhidden'], float(1 - occluded(fa, cf, fa.pts).mean())

if __name__ == '__main__':
    hilly = [a for a in ids('all') if F.earns_3d(Activity(a))]; rows = {}
    variants = [('as written', False, 0), ('ink', True, 0), ('grid +1', False, 1), ('grid +2', False, 2), ('ink, grid +1', True, 1)]
    for a in hilly:
        act = Activity(a); fa = refine(a)[0]
        for name, use_ink, finer in variants:
            g = F.Grid(act) if not finer else Grid(act, fa, finer); pose = pick(act, g, use_ink)
            rows[a, name] = (pose, getattr(g, 'tiles', None) or math.ceil(g.nx / 256) * math.ceil(g.ny / 256), g.z, [seen(act, fa, f, pose) for f in NAMES])
        print(a, ' | '.join(f"{n}: {rows[a, n][0][0]}/{rows[a, n][0][1]} z{rows[a, n][2]} unhidden fine " + '/'.join('%.2f' % x[4] for x in rows[a, n][3]) + ' distinct ' + '/'.join('%.0f' % x[1] for x in rows[a, n][3]) for n, _, _ in variants), flush=True)
    print()
    for name, _, _ in variants:
        v = np.array([rows[a, name][3] for a in hilly]); t = [rows[a, name][1] for a in hilly]
        print(f"{name:13} line dp card/Half/Peek {v[:, 0, 0].mean():5.0f} {v[:, 1, 0].mean():5.0f} {v[:, 2, 0].mean():5.0f} | distinct line {v[:, 0, 1].mean():5.0f} {v[:, 1, 1].mean():5.0f} {v[:, 2, 1].mean():5.0f} | climb median {np.median(v[:, 0, 2]):3.0f} {np.median(v[:, 1, 2]):3.0f} {np.median(v[:, 2, 2]):3.0f}"
              f" | least unhidden on fine terrain {v[:, 0, 4].min():.2f} {v[:, 1, 4].min():.2f} {v[:, 2, 4].min():.2f}, under .98 on {int((v[:, :, 4].min(1) < .98).sum())} of {len(hilly)} | grid cells of 256 read: mean {np.mean(t):.1f} most {max(t)}")
