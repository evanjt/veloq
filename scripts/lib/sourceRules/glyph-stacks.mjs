import { named } from './shared.mjs';

// The layer specs that name a label, which the structural test over the specs
// does not read for its font stack.
const LAYER_SCRIPTS = [
  'src/features/maps/lib/activityMapLayerSpecs.ts',
  'src/features/maps/lib/regionalMapLayerSpecs.ts',
];

// A label with no `text-font` takes the style spec's default stack, which the
// app does not carry, so its glyphs cost a bridge round trip and a 404.
export default {
  catches:
    'a 3D map label with no bundled text-font, which fetches its glyphs off the network and 404s',
  pathspec: LAYER_SCRIPTS,
  check(sources) {
    const out = named(sources, LAYER_SCRIPTS);
    let labelled = 0;
    for (const file of LAYER_SCRIPTS) {
      const text = sources.get(file);
      if (text === undefined) continue;
      const fields = text.split("'text-field'").length - 1;
      const fonts = text.split("'text-font'").length - 1;
      labelled += fields;
      if (fonts !== fields) {
        out.push(`${file}  names ${fields} text-field and ${fonts} text-font`);
      }
    }
    // A script may draw only icons, but a set with no label at all means the
    // labels moved somewhere this rule does not read.
    if (labelled === 0)
      out.push(`${LAYER_SCRIPTS.join(', ')}  have no text-field for this rule to read`);
    return out;
  },
  fix: "give every 'text-field' a 'text-font' from BUNDLED_GLYPH_STACKS in the same layout",
};
