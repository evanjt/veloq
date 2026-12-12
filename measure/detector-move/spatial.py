"""Judge two section catalogues over one corpus by geometry alone.

    python3 -I spatial.py TRACKS_PREFIX BEFORE.sections.jsonl AFTER.sections.jsonl OUT_PREFIX

TRACKS_PREFIX names the `.tracks.idx` and `.tracks.bin` pair written by
`detector_move_probe.rs`. Nothing here asks the detector what a pass is. A
track covers a section when at least COVER of the line's stations lie within
TOL_M of the track and the 95th percentile of the station offsets is under
TOL_M. A false member is listed and does not cover. A missed ride covers and
is not listed. Sections are paired across the two catalogues by shared
ground, never by id.
"""
import json
import sys

import numpy as np
from scipy.spatial import cKDTree

R = 6371000.0
STATION_M = 5.0
TOL_M = 20.0
WIDE_M = 50.0
COVER = 0.9
GAP_M = 100.0          # a longer jump between fixes is not drawn as ridden ground
PAIR = 0.5             # shared ground, both ways, that makes two lines one section
SAME = 0.95


def ecef(latlon):
    la = np.radians(latlon[:, 0])
    lo = np.radians(latlon[:, 1])
    return R * np.column_stack((np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)))


def densify(p, step, gap=None):
    """Points every `step` metres along the polyline p, vertices kept."""
    if len(p) < 2:
        return p
    out = [p[:1]]
    d = np.linalg.norm(p[1:] - p[:-1], axis=1)
    for i in np.nonzero(d > step)[0]:
        if gap is not None and d[i] > gap:
            continue
        n = int(d[i] // step)
        t = (np.arange(1, n + 1) / (n + 1))[:, None]
        out.append((i, p[i] + t * (p[i + 1] - p[i])))
    extra = [x[1] for x in out[1:]]
    return np.vstack([p] + extra) if extra else p


def stations(p):
    """Stations every STATION_M along the line, both ends included."""
    d = np.linalg.norm(p[1:] - p[:-1], axis=1)
    s = np.concatenate(([0.0], np.cumsum(d)))
    total = s[-1]
    at = np.linspace(0.0, total, max(2, int(total // STATION_M) + 1))
    return np.column_stack([np.interp(at, s, p[:, k]) for k in range(3)]), total


def load_tracks(prefix):
    raw = np.fromfile(prefix + '.tracks.bin', dtype='<f8').reshape(-1, 2)
    ids, trees, boxes, at = [], [], [], 0
    for line in open(prefix + '.tracks.idx'):
        tid, n = line.split()
        n = int(n)
        pts = densify(ecef(raw[at:at + n]), STATION_M, GAP_M)
        at += n
        ids.append(tid)
        trees.append(cKDTree(pts))
        boxes.append((pts.min(axis=0) - WIDE_M, pts.max(axis=0) + WIDE_M))
    return ids, trees, np.array([b[0] for b in boxes]), np.array([b[1] for b in boxes])


def load_sections(path):
    out = []
    for line in open(path):
        s = json.loads(line)
        st, total = stations(ecef(np.array(s['polyline'])))
        out.append({'id': s['id'], 'members': set(s['members']), 'st': st, 'len': total, 'visits': s['visits']})
    return out


def judge(sections, ids, trees, lo, hi):
    """Per section: who covers it at TOL_M and at WIDE_M, and each member's figures."""
    index = {t: i for i, t in enumerate(ids)}
    for s in sections:
        st = s['st']
        smin, smax = st.min(axis=0), st.max(axis=0)
        near = np.nonzero(np.all(lo <= smax, axis=1) & np.all(hi >= smin, axis=1))[0]
        cover, wide, fig = set(), set(), {}
        for a in near:
            d, _ = trees[a].query(st, distance_upper_bound=WIDE_M * 4)
            c20 = float(np.mean(d <= TOL_M))
            d = np.where(np.isfinite(d), d, WIDE_M * 4)
            med, p95 = float(np.median(d)), float(np.percentile(d, 95))
            if c20 >= COVER and p95 < TOL_M:
                cover.add(ids[a])
            if float(np.mean(d <= WIDE_M)) >= COVER and p95 < WIDE_M:
                wide.add(ids[a])
            if ids[a] in s['members']:
                fig[ids[a]] = (c20, med, p95)
        for m in s['members']:
            if m not in fig:
                fig[m] = (0.0, WIDE_M * 4, WIDE_M * 4) if m in index else None
        s['cover'], s['wide'], s['fig'] = cover, wide, fig
        s['true'] = s['members'] & cover
        s['false'] = s['members'] - cover
        s['missed'] = cover - s['members']
        s['false_wide'] = s['members'] - wide
        s['missed_wide'] = wide - s['members']


def shared(a_sections, b_sections):
    """share[i][j]: the part of a's line i within TOL_M of b's line j, and the
    part within TOL_M of any b line."""
    pts = np.vstack([s['st'] for s in b_sections])
    owner = np.concatenate([np.full(len(s['st']), j) for j, s in enumerate(b_sections)])
    tree = cKDTree(pts)
    share = np.zeros((len(a_sections), len(b_sections)))
    union = np.zeros(len(a_sections))
    for i, s in enumerate(a_sections):
        hits = tree.query_ball_point(s['st'], TOL_M)
        union[i] = np.mean([len(h) > 0 for h in hits])
        for h in hits:
            for j in set(owner[h].tolist()):
                share[i, j] += 1
        share[i] /= len(s['st'])
    return share, union


def totals(sections):
    m = sum(len(s['members']) for s in sections)
    t = sum(len(s['true']) for s in sections)
    f = sum(len(s['false']) for s in sections)
    x = sum(len(s['missed']) for s in sections)
    return {
        'sections': len(sections), 'line_km': sum(s['len'] for s in sections) / 1000,
        'members': m, 'true': t, 'false': f, 'missed': x,
        'false_wide': sum(len(s['false_wide']) for s in sections),
        'missed_wide': sum(len(s['missed_wide']) for s in sections),
        'true_km': sum(s['len'] * len(s['true']) for s in sections) / 1000,
        'precision': t / m if m else 1.0, 'recall': t / (t + x) if t + x else 1.0,
    }


def cell(s):
    if s is None:
        return ['', '', '', '', '', '', '']
    return [s['id'], f"{s['len']:.0f}", str(len(s['members'])), str(len(s['true'])), str(len(s['false'])), str(len(s['missed'])), str(len(s['moved']))]


def main():
    tracks, before_path, after_path, out = sys.argv[1:5]
    ids, trees, lo, hi = load_tracks(tracks)
    before, after = load_sections(before_path), load_sections(after_path)
    judge(before, ids, trees, lo, hi)
    judge(after, ids, trees, lo, hi)
    if not before or not after:
        fwd = rev = np.zeros((len(before), len(after)))
        ub, ua = np.zeros(len(before)), np.zeros(len(after))
    else:
        fwd, ub = shared(before, after)
        rev, ua = shared(after, before)
        rev = rev.T
    both = np.minimum(fwd, rev)
    pair_b, pair_a = {}, {}
    for flat in np.argsort(-both, axis=None):
        i, j = divmod(int(flat), both.shape[1])
        if both[i, j] < PAIR:
            break
        if i not in pair_b and j not in pair_a:
            pair_b[i], pair_a[j] = j, i

    # A true membership is kept when the ride is also a true member of a line
    # on the other side that lies over at least half of this one.
    for i, b in enumerate(before):
        hosts = [after[j] for j in np.nonzero(fwd[i] >= PAIR)[0]] if fwd.shape[1] else []
        b['moved'] = {r for r in b['true'] if not any(r in a['true'] for a in hosts)}
    for j, a in enumerate(after):
        hosts = [before[i] for i in np.nonzero(rev[:, j] >= PAIR)[0]] if rev.shape[0] else []
        a['moved'] = {r for r in a['true'] if not any(r in b['true'] for b in hosts)}

    rows = []
    count = {}
    for i, b in enumerate(before):
        if i in pair_b:
            a = after[pair_b[i]]
            same_line = both[i, pair_b[i]] >= SAME and abs(a['len'] - b['len']) <= 0.02 * b['len']
            if same_line and a['members'] == b['members']:
                status = 'unchanged'
            elif same_line:
                status = 'members'
            else:
                status = 'redrawn'
            note = f"shared {both[i, pair_b[i]]:.2f}"
        else:
            a = None
            j = int(np.argmax(fwd[i])) if fwd.shape[1] else -1
            host = after[j] if j >= 0 else None
            kept = len(b['members'] & host['members']) if host else 0
            if ub[i] >= 0.8:
                status = 'merged'
            elif ub[i] < 0.5:
                status = 'dropped'
            else:
                status = 'part-dropped'
            note = f"ground kept {ub[i]:.2f}" + (f", {fwd[i, j]:.2f} under {host['id']} ({host['len']:.0f} m) holding {kept} of its {len(b['members'])}" if host and fwd[i, j] > 0 else '')
        count[status] = count.get(status, 0) + 1
        eb = len(b['false']) + len(b['missed'])
        ea = len(a['false']) + len(a['missed']) if a else None
        if a is None:
            reads = 'loss' if len(b['true']) >= max(3, len(b['false']) + 1) and status != 'merged' else ('folded' if status == 'merged' else 'correction')
        elif status == 'unchanged':
            reads = ''
        else:
            gain = len(a['true']) - len(b['true'])
            reads = 'better' if (ea < eb and gain >= 0) or (ea <= eb and gain > 0) else 'worse' if (ea > eb and gain <= 0) or (ea >= eb and gain < 0) else 'same' if ea == eb and gain == 0 else 'mixed'
        rows.append([status, reads] + cell(b) + cell(a) + [note])
    for j, a in enumerate(after):
        if j in pair_a:
            continue
        status = 'added' if ua[j] < 0.5 else 'recut' if ua[j] >= 0.8 else 'part-added'
        count[status] = count.get(status, 0) + 1
        reads = 'gain' if len(a['true']) >= max(3, len(a['false']) + 1) else 'doubtful'
        rows.append([status, reads] + cell(None) + cell(a) + [f"ground held before {ua[j]:.2f}"])

    head = ['status', 'reads', 'before', 'm', 'members', 'true', 'false', 'missed', 'lost', 'after', 'm', 'members', 'true', 'false', 'missed', 'new', 'note']
    with open(out + '.table.tsv', 'w') as f:
        f.write('\t'.join(head) + '\n')
        for r in rows:
            f.write('\t'.join(r) + '\n')
    with open(out + '.members.tsv', 'w') as f:
        f.write('side\tsection\tactivity\tcover20\tmedian_m\tp95_m\tverdict\n')
        for side, secs in (('before', before), ('after', after)):
            for s in secs:
                for m in sorted(s['members']):
                    g = s['fig'][m]
                    if g is None:
                        f.write(f"{side}\t{s['id']}\t{m}\t\t\t\tno track\n")
                    else:
                        f.write(f"{side}\t{s['id']}\t{m}\t{g[0]:.2f}\t{g[1]:.1f}\t{g[2]:.1f}\t{'true' if m in s['true'] else 'false'}\n")
                for m in sorted(s['missed']):
                    f.write(f"{side}\t{s['id']}\t{m}\t\t\t\tmissed\n")
    tb, ta = totals(before), totals(after)
    tb['true_not_kept'] = sum(len(s['moved']) for s in before)
    ta['true_not_kept'] = sum(len(s['moved']) for s in after)
    tb['true_not_kept_km'] = sum(len(s['moved']) * s['len'] for s in before) / 1000
    ta['true_not_kept_km'] = sum(len(s['moved']) * s['len'] for s in after) / 1000
    reads = {}
    for r in rows:
        if r[1]:
            reads[r[1]] = reads.get(r[1], 0) + 1
    with open(out + '.summary.json', 'w') as f:
        json.dump({'before': tb, 'after': ta, 'status': count, 'reads': reads}, f, indent=1)
    print(json.dumps({'before': tb, 'after': ta, 'status': count, 'reads': reads}))


main()
