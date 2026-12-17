import { named } from './shared.mjs';

const PICKER_OPENINGS = {
  'src/features/fitness/hooks/useFitnessWindow.ts': 'FITNESS_DEFAULT_PERIOD',
  'src/features/routes/hooks/useSectionUIState.ts': 'DEFAULT_PERIOD',
  'src/features/insights/components/StrengthTab.tsx': 'DEFAULT_PERIOD',
  'src/features/maps/screens/MapScreen.tsx': 'DEFAULT_MAP_PERIOD',
};

// Every picker opens on the shared period, and the map on its own. A literal
// in any one of them is how the four drifted apart.
export default {
  catches: 'a period picker opening on a literal of its own rather than the shared default',
  pathspec: Object.keys(PICKER_OPENINGS),
  check(sources) {
    const out = named(sources, Object.keys(PICKER_OPENINGS));
    for (const [file, constant] of Object.entries(PICKER_OPENINGS)) {
      const text = sources.get(file);
      if (text === undefined) continue;
      const initialiser = text.match(
        /useState<(?:TimeRange|SectionTimeRange|StrengthPeriod|MapPeriod)>\(([^)]*)\)/
      );
      if (!initialiser) {
        out.push(`${file}  has no period useState for this rule to read`);
        continue;
      }
      // A screen may open on something a link handed it, `entryRange ??
      // FITNESS_DEFAULT_PERIOD` on the fitness tab, but the fallback is the constant.
      const expression = initialiser[1].trim();
      if (!expression.endsWith(constant) || /['"`]/.test(expression)) {
        out.push(`${file}  opens on \`${expression}\`, not on ${constant}`);
      }
    }
    return out;
  },
  fix: 'open the picker on its screen constant, falling back to it after any handed-in range',
};
