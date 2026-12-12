// The insight sheet is opened from the Insights tab, so a card targeting the
// tab closes the sheet and lands where the athlete already was. The strength tab is the one tab of
// that screen the strength cards open on purpose, since it shows the lifts the card is about.
export default {
  catches: 'an insight card sending the athlete to the Insights tab the sheet was opened from',
  pathspec: ['src/features/insights/generators'],
  check(sources) {
    const out = [];
    for (const [file, text] of sources) {
      if (!/\.ts$/.test(file)) continue;
      for (const [, target] of text.matchAll(/navigationTarget:\s*'([^']*)'/g)) {
        if (target.startsWith('/insights') && !target.startsWith('/insights?tab=strength')) {
          out.push(`${file}  targets ${target}`);
        }
      }
    }
    return out;
  },
  fix: 'send the card to the thing it is a picture of',
};
