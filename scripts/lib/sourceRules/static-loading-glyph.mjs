import { TESTS, linesMatching } from './shared.mjs';

// A wait shows motion. The `loading` and `progress-download` glyphs are
// still, and screens used them as though they turned.
export default {
  catches: 'a wait drawn as the static loading glyph, which never turns',
  pathspec: ['src'],
  check(sources) {
    const out = [];
    for (const [file, text] of sources) {
      if (!/\.tsx$/.test(file) || TESTS.test(file)) continue;
      out.push(...linesMatching(file, text, /name="loading"|progress-download/));
    }
    return out;
  },
  fix: 'draw an ActivityIndicator for a wait; keep a static glyph for a settled state',
};
