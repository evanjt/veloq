// The connect page's top bar names the screen (`web/connect/shell/TopBar.tsx`, from the page
// table in `web/connect/pages.ts`). A page that draws the same name again as an h1 or h2 shows
// its title twice on every screen. A heading that carries something the top bar does not, such as
// a panel's own name beside its list, is a panel title at h3.
//
// Counted: an `<h1>` or `<h2>` whose text is a literal `connectPage.*.heading` or
// `connectPage.screens.*` key. A name read from data is not counted, and the shell test in
// `src/__tests__/web/connectShell.browser.test.ts` covers those.
const HEADING = /<h([12])\b[^>]*>([\s\S]*?)<\/h\1>/g;
const SCREEN_KEY = /['"`]connectPage\.(?:[\w.]*\.heading|screens\.\w+)['"`]/;

function titleFailures(source) {
  const found = [];
  for (const match of source.matchAll(HEADING)) {
    if (!SCREEN_KEY.test(match[2])) continue;
    const line = source.slice(0, match.index).split('\n').length;
    found.push({ line, level: match[1] });
  }
  return found;
}

export default {
  catches:
    'a connect page drawing its own screen name as an h1 or h2 under the top bar, which already shows it, so the title appears twice',
  pathspec: ['web/connect/pages'],
  check(sources) {
    const failures = [];
    for (const [file, text] of sources) {
      if (!file.endsWith('.tsx')) continue;
      for (const { line, level } of titleFailures(text)) {
        failures.push(
          `${file}:${line} a page heading at h${level} carries the screen's name, which the top bar already shows. Use a panel title (h3) or drop it.`
        );
      }
    }
    return failures;
  },
  fix: 'drop the heading, since the top bar already names the screen, or make it a panel title at h3',
};
