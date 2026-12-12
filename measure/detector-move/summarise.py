"""Print one line per corpus from the `spatial.py` summaries sharing a prefix."""
import glob
import json
import sys

prefix = sys.argv[1]
keys = ['sections', 'line_km', 'members', 'true', 'false', 'missed', 'false_wide', 'missed_wide', 'true_km', 'true_not_kept', 'true_not_kept_km']
print('corpus\tside\t' + '\t'.join(keys) + '\tprecision\trecall')
for path in sorted(glob.glob(prefix + '*.summary.json')):
    s = json.load(open(path))
    name = path[len(prefix):-len('.summary.json')]
    for side in ('before', 'after'):
        t = s[side]
        print(f"{name}\t{side}\t" + '\t'.join(f"{t[k]:.1f}" if isinstance(t[k], float) else str(t[k]) for k in keys)
              + f"\t{t['precision']:.3f}\t{t['recall']:.3f}")
    print(f"{name}\tstatus\t{json.dumps(s['status'], sort_keys=True)}\treads\t{json.dumps(s['reads'], sort_keys=True)}")
