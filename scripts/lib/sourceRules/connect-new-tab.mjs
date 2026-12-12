// A link that opens a new tab says so. The kit's `ExternalLink` in `web/connect/ui/Button.tsx`
// draws the icon and the words a screen reader reads, so it is the only place that sets
// `target="_blank"`.
const KIT = 'web/connect/ui/';
const NEW_TAB = /target\s*[=:]\s*\{?\s*['"]_blank['"]/;

export default {
  catches: 'a link that opens a new tab without telling the athlete',
  pathspec: ['web/connect'],
  check(sources) {
    const failures = [];
    for (const [file, text] of sources) {
      if (!/\.(tsx?|jsx?)$/.test(file) || file.startsWith(KIT)) continue;
      if (NEW_TAB.test(text)) failures.push(`${file} opens a new tab itself.`);
    }
    return failures;
  },
  fix: 'open the link with ExternalLink from web/connect/ui/Button.tsx, which draws the icon and says it opens a new tab',
};
