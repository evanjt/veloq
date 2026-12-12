import { TESTS } from './shared.mjs';

export default {
  catches: 'a numeric expression joined to a bare translated noun on the same line',
  pathspec: ['src/features', 'src/app'],
  check(sources) {
    const out = [];
    const adjacentLabels = new Set([
      'units.bpm',
      'units.watts',
      'units.ms',
      'units.seconds',
      'units.metres',
      'units.times',
      'metrics.fatigue',
      'sectionHistory.unavailable',
      'backgroundJobs.progressPercent',
    ]);
    for (const [file, source] of sources) {
      if (!/\.tsx$/.test(file) || TESTS.test(file)) continue;
      source.split('\n').forEach((line, index) => {
        const joins = [
          ...line.matchAll(/\$\{[^}]+\}[\s·]*\$\{t\('([^']+)'/g),
          ...line.matchAll(/\{[^{}]+\}\s+\{t\('([^']+)'/g),
        ];
        if (joins.some((join) => !adjacentLabels.has(join[1]))) {
          out.push(`${file}:${index + 1}  ${line.trim()}`);
        }
      });
    }
    return out;
  },
  fix: 'interpolate the count inside one plural translation',
};
