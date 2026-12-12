// Every deep link a Maestro flow follows goes through helpers/open-link.yaml.
//
// iOS raises its "Open in <app>?" sheet some time after the link is followed,
// and on a fresh hosted simulator that is later than a one-shot conditional tap
// waits. The conditional is then false, nothing taps the sheet afterwards, and
// the screen under it is asserted behind the sheet. The helper polls for the
// target screen and taps the sheet whenever it is up, so the sheet has one
// owner and a bare `openLink:` is the three-step shape that loses the race.
const HELPER = '.maestro/helpers/open-link.yaml';
const BARE = /^\s*(?:-\s+)?openLink\s*:/;
// The sheet can leave between the visibility check and the tap, and a tap that
// must find it then fails the flow on a screen that needed nothing.
const SHEET_TAP = /^\s*(?:-\s+)?tapOn\s*:\s*["']?Open["']?\s*$/;

export default {
  catches:
    'a Maestro flow following a deep link with a one-shot tap on the iOS open-in-app sheet, which a late sheet outlives so the flow asserts its screen behind the sheet',
  pathspec: ['.maestro'],
  check(sources) {
    const failures = [];
    for (const [file, text] of sources) {
      if (!file.endsWith('.yaml') || file === HELPER) continue;
      text.split('\n').forEach((line, index) => {
        if (BARE.test(line)) {
          failures.push(`${file}:${index + 1}  bare openLink, outside ${HELPER}: ${line.trim()}`);
        }
        if (SHEET_TAP.test(line)) {
          failures.push(
            `${file}:${index + 1}  tap of the open sheet that is not optional: ${line.trim()}`
          );
        }
      });
    }
    return failures;
  },
  fix: `run the link through ${HELPER} with env LINK and TARGET, the id of the link's screen, and tap the open sheet only as tapOn: {text: "Open", optional: true}`,
};
