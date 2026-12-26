// The docs capture scripts run under tsx in Node, which cannot transform React Native or
// load Expo. A native import on their path leaves every docs walk uncapturable.
import { spawnSync } from 'node:child_process';

const SCRIPTS = ['scripts/capture-docs-walks.ts', 'scripts/connect-screenshots.ts'];
const failures = [];
for (const script of SCRIPTS) {
  const run = spawnSync('npx', ['tsx', '-e', `import('./${script}')`], {
    encoding: 'utf8',
    timeout: 90_000,
  });
  // capture-docs-walks prints its usage and exits when it is given no arguments, which means it loaded.
  if (run.status !== 0 && !/^usage:/m.test(run.stderr)) {
    const detail = `${run.stderr}${run.stdout}`
      .split('\n')
      .filter((line) => line.trim() && !line.startsWith('npm notice') && !/^\s+at /.test(line))
      .slice(0, 6)
      .join('\n');
    failures.push(`${script} does not load under tsx:\n${detail}`);
  }
}
if (failures.length) {
  console.error(failures.join('\n\n'));
  process.exit(1);
}
