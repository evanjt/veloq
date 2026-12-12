import { named } from './shared.mjs';

// A filter chip and a segmented control are choices, not actions. The kit draws them from their
// own elements and styles, so neither takes the look of the page's action buttons.
const FILES = ['web/connect/ui/Chip.tsx', 'web/connect/ui/SegmentedControl.tsx'];
const ACTION = [
  /import[^;]*\bButton\b[^;]*from\s*['"]@mantine\//s,
  /import[^;]*\bActionIcon\b[^;]*from\s*['"]@mantine\//s,
  /from\s*['"]\.\/Button['"]/,
  /<(Kit)?Button[\s.>]/,
];

export default {
  catches:
    'a filter chip or a segmented control drawn from the kit button again, so a choice shares a variant with the page actions and reads as one',
  pathspec: ['web/connect'],
  check(sources) {
    const failures = named(sources, FILES);
    for (const file of FILES) {
      const text = sources.get(file);
      if (text === undefined) continue;
      if (ACTION.some((pattern) => pattern.test(text))) {
        failures.push(
          `${file} draws its choice with a button. A chip or segment is not an action.`
        );
      }
    }
    return failures;
  },
  fix: 'draw the choice from its own element and styles, as web/connect/ui/Chip.tsx and SegmentedControl.tsx do, not from the kit Button',
};
