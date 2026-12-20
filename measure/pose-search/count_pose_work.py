"""Work counters of the one-pose search, per activity: DEM tiles, grid cells, terrain reads, fits.

Run beside the camera harness: python3 count_pose_work.py HARNESS_DIR JUDGE_DIR.
A terrain read is one bilinear lookup on the fixed grid. A fit is one closed-form camera fit.
Prints ids as ordinals only."""
import glob, math, os, sys

import numpy as np

harness, judge = sys.argv[1], sys.argv[2]
sys.path[:0] = [harness, judge]
import cam as C  # noqa: E402
import final as F  # noqa: E402

counts = {"reads": 0, "fits": 0}
ground = F.Grid.ground
fit = C.fit


def counted_ground(self, e, n):
    counts["reads"] += int(np.size(e))
    return ground(self, e, n)


def counted_fit(*args, **kwargs):
    counts["fits"] += 1
    return fit(*args, **kwargs)


F.Grid.ground = counted_ground
C.fit = counted_fit

rows = []
ids = sorted(os.path.basename(p)[:-4] for p in glob.glob(f"{harness}/data/acts/*.npz"))
for ordinal, aid in enumerate(ids):
    act = C.Activity(aid)
    if not F.earns_3d(act):
        continue
    grid = F.Grid(act)
    tile = act.k / 2 ** grid.z
    # Tiles of the fixed zoom the grown box touches, in each axis.
    x0, x1 = (act.x0 * act.k + grid.lo[0]) / tile, (act.x0 * act.k + grid.hi[0]) / tile
    y0, y1 = (act.y0 * act.k - grid.hi[1]) / tile, (act.y0 * act.k - grid.lo[1]) / tile
    tiles = (math.floor(x1) - math.floor(x0) + 1) * (math.floor(y1) - math.floor(y0) + 1)
    counts["reads"] = counts["fits"] = 0
    F.pick(act)
    rows.append((ordinal, grid.z, tiles, grid.nx * grid.ny, counts["reads"], counts["fits"]))

print("activity zoom tiles cells reads fits")
for row in rows:
    print(*row)
cols = np.array(rows)
print("n", len(rows))
for name, i in (("tiles", 2), ("cells", 3), ("reads", 4), ("fits", 5)):
    print(name, "min", cols[:, i].min(), "median", int(np.median(cols[:, i])), "max", cols[:, i].max())
print("zooms", sorted(set(cols[:, 1].tolist())))
