// Handset scripts read the application id, they do not spell it.
//
// `scripts/lib/maestro-app-id.sh` resolves the id from `APP_ID` or the build
// variant. A script that writes `com.veloq.app.dev` into its own source drives
// or pulls from that package whatever variant is installed, so a run against
// another variant reads the wrong app. Comments may name the ids. The helper
// itself holds them, and the two allowed scripts name one on purpose, because
// they capture the data a released build wrote.

const ALLOWED = new Set(['scripts/capture-v12-fixture.sh', 'scripts/upgrade-test.sh']);

export default {
  catches:
    'a handset script spelling the application id, so a run against another build variant drives or pulls from the wrong package',
  pathspec: ['scripts'],
  check(sources) {
    const failures = [];
    for (const [file, text] of sources) {
      if (!/^scripts\/[^/]+\.sh$/.test(file) || ALLOWED.has(file)) continue;
      text.split('\n').forEach((line, i) => {
        if (/^\s*#/.test(line)) return;
        if (/com\.veloq\.app\b/.test(line)) failures.push(`${file}:${i + 1}  ${line.trim()}`);
      });
    }
    return failures;
  },
  fix: 'source scripts/lib/maestro-app-id.sh and call veloq_maestro_app_id',
};
