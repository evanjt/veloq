"""Print a worked example of each documented rule from the function that owns it.

Each file in examples/ is mounted as a test child of the module it is named for,
so it reads that module's private functions with no change to them. recording.ts
runs through Jest. The sources are put back when the run ends.

Usage: python3 measure/docs-rules/run.py
"""
import os, re, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
RUST = os.path.normpath(os.path.join(HERE, '../../modules/veloqrs/rust'))
SRC = os.path.join(RUST, 'veloqrs/src')
F = 'persistence/fitness/'
S = 'persistence/sections/'
OWNERS = {
    'ride_metrics': F + 'ride_metrics.rs', 'curves_local': F + 'curves_local.rs',
    'fitness_series': F + 'fitness_series.rs', 'derivations': F + 'derivations.rs',
    'zones': 'persistence/screens/zones.rs', 'form': 'form.rs', 'wellness': 'persistence/wellness.rs',
    'vertical_power': 'metrics/vertical_power.rs', 'grade_cost': 'metrics/grade_cost.rs',
    'correlation': 'stats/correlation.rs', 'trend_table': 'stats/trend_table.rs',
    'attempt_histogram': S + 'attempt_histogram.rs', 'ranking': S + 'ranking.rs', 'lap_timing': S + 'lap_timing.rs',
    'records': 'persistence/records.rs', 'aggregate': 'strength/aggregate.rs',
    'screens_strength': 'persistence/screens/strength.rs', 'loading': 'strength/loading.rs',
    'raster': 'heatmap/raster.rs', 'under_point': 'persistence/under_point.rs',
    'ride_uploads': 'persistence/ride_uploads.rs', 'follower': 'persistence/routes/follower.rs', 'lib': 'lib.rs',
}
kept = {}
try:
    for name, owner in OWNERS.items():
        path = os.path.join(SRC, owner)
        kept[path] = open(path).read()
        example = os.path.join(HERE, 'examples', name + '.rs')
        with open(path, 'a') as out:
            out.write(f'\n#[cfg(test)]\n#[path = "{example}"]\nmod docs_rules_examples;\n')
    run = subprocess.run(
        ['cargo', 'test', '-p', 'veloqrs', '--lib', 'docs_rules', '--', '--nocapture', '--test-threads', '1'],
        cwd=RUST, capture_output=True, text=True)
finally:
    for path, text in kept.items():
        open(path, 'w').write(text)
rows = re.findall(r'RULE\|(.*)', run.stdout)
ROOT = os.path.normpath(os.path.join(HERE, '../..'))
suite = os.path.join(ROOT, 'src/__tests__/docsRulesExamples.test.ts')
shutil.copy(os.path.join(HERE, 'examples/recording.ts'), suite)
try:
    app = subprocess.run(['npx', 'jest', '--config', 'config/jest.config.js', suite],
                         cwd=ROOT, capture_output=True, text=True)
finally:
    os.remove(suite)
rows += re.findall(r'RULE\|(.*)', app.stdout)
for row in rows:
    print('| ' + ' | '.join(row.split('|')) + ' |')
if run.returncode or app.returncode or not rows:
    said = run.stderr + run.stdout + app.stderr
    sys.exit('\n'.join(re.findall(r'(?:error|panicked|●)[^\n]*\n[^\n]*', said)[:40]))
