import { TESTS, linesMatching } from './shared.mjs';

// iOS Smart Invert inverts every view that does not opt out, so a map or a
// photo becomes a negative: satellite imagery, the terrain drape, route and
// heatmap hues, faces. Every on-screen map WebView and every `Image` drawn
// from a URI carries `accessibilityIgnoresInvertColors`, on itself or on an
// element around it. The snapshot workers are never seen, since they render
// behind the content at near-zero opacity, and their output reaches the
// screen through an `Image` this holds.
// The icon set renders a text holding a private-use character, so a glyph
// drawn with it directly is a stop of its own for a screen reader, which
// reads it as nothing or as the codepoint. `Icon` in the shared UI draws it
// hidden unless it is given a label, and every glyph outside that directory
// goes through it.
export default {
  catches:
    'an icon glyph drawn outside the shared Icon, which a screen reader stops on and reads as a private-use character',
  pathspec: ['src'],
  check(sources) {
    const out = [];
    for (const [file, text] of sources) {
      if (!file.endsWith('.tsx') || TESTS.test(file) || file.startsWith('src/shared/ui/')) continue;
      out.push(...linesMatching(file, text, /<MaterialCommunityIcons\b/));
    }
    return out;
  },
  fix: 'draw the glyph with Icon from @/shared/ui, and give it an accessibilityLabel only when nothing beside it says what it means',
};
