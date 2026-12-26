import { linesMatching, named, objectLiteral, propertyName, ts } from './shared.mjs';

/**
 * Files that draw a back-pointing glyph the rule should not read as a screen's
 * own back button, by the one glyph each may draw. Either the glyph is for
 * something other than leaving the screen, or it is the chip a native header's
 * left slot takes over a map hero, where the stack draws the header and the
 * file draws only that chip. Any other back glyph there still fails.
 */
const NOT_BACK_GLYPHS = {
  // Steps a trim handle one point earlier.
  'src/features/routes/components/SectionTrimOverlay.tsx': 'chevron-left',
  // Steps the week plan card to the week before.
  'src/features/fitness/components/sections/WeekPlanCard.tsx': 'chevron-left',
  // Steps the date picker's shown month one earlier.
  'src/shared/ui/DatePicker.tsx': 'chevron-left',
  // Step the plan screens, and the two activity pickers, to the week or screenful before.
  'src/features/plan/screens/PlanScreen.tsx': 'chevron-left',
  'src/features/plan/screens/PlanWeeksView.tsx': 'chevron-left',
  'src/features/plan/screens/PlanActivitySheet.tsx': 'chevron-left',
  'src/features/plan/screens/PlanForActivitySheet.tsx': 'chevron-left',
  // A labelled pill that returns to the feature tour, not down the stack.
  'src/features/settings/components/whatsNew/TourReturnPill.tsx': 'arrow-left',
  // The `headerLeft` of a map-hero header: the native stack draws the header,
  // and this is only its back chip.
  'src/shared/app/HeroHeaderButtons.tsx': 'arrow-left',
};

// The navigation chrome is the platform's, declared once per route in
// `screenHeaders`, and no screen draws a back button or header row of its own.
export default {
  catches:
    'a screen drawing its own back button or header row, or the root stack turning the native header off',
  pathspec: ['src/app', 'src/shared', 'src/features'],
  check(sources) {
    const out = named(sources, ['src/app/_layout.tsx', 'src/shared/app/screenHeaders.ts']);
    for (const [file, text] of sources) {
      if (!/\.tsx?$/.test(file)) continue;
      out.push(...linesMatching(file, text, /\bbackButton\b/));
      text.split('\n').forEach((line, i) => {
        const glyph = line.match(/(?:icon|name)=\{?["'](arrow-left|chevron-left|arrow-back)["']/);
        if (glyph && NOT_BACK_GLYPHS[file] !== glyph[1]) {
          out.push(`${file}:${i + 1}  ${line.trim()}`);
        }
      });
    }

    const headers = objectLiteral(
      sources.get('src/shared/app/screenHeaders.ts') ?? '',
      'SCREEN_HEADERS'
    );
    if (!headers && sources.has('src/shared/app/screenHeaders.ts')) {
      out.push(
        'src/shared/app/screenHeaders.ts  has no SCREEN_HEADERS object for this rule to read'
      );
    }
    // The login screen and the map tab take no header, so the ban on a
    // hand-rolled title row does not reach them.
    const headered = (headers?.properties ?? [])
      .filter((p) => ts.isPropertyAssignment(p) && p.initializer.kind !== ts.SyntaxKind.NullKeyword)
      .map(propertyName)
      .filter(Boolean);
    if (headers && headered.length === 0) {
      out.push('src/shared/app/screenHeaders.ts  names no route that takes a header');
    }
    for (const route of headered) {
      const file = [`src/app/${route}.tsx`, `src/app/${route}/index.tsx`].find((f) =>
        sources.has(f)
      );
      if (!file) continue;
      out.push(
        ...linesMatching(file, sources.get(file), /style=\{(?:\[)?(?:styles|shared)\.header\b/)
      );
    }

    // A headered tab root is a stack of one screen, so its header is the
    // platform's: the tab needs its own stack layout and draws no title row.
    const tabHeaders = objectLiteral(
      sources.get('src/shared/app/screenHeaders.ts') ?? '',
      'TAB_HEADERS'
    );
    if (!tabHeaders && sources.has('src/shared/app/screenHeaders.ts')) {
      out.push('src/shared/app/screenHeaders.ts  has no TAB_HEADERS object for this rule to read');
    }
    const headeredTabs = (tabHeaders?.properties ?? [])
      .filter((p) => ts.isPropertyAssignment(p) && p.initializer.kind !== ts.SyntaxKind.NullKeyword)
      .map(propertyName)
      .filter(Boolean);
    for (const tab of headeredTabs) {
      const layoutFile = `src/app/(tabs)/${tab}/_layout.tsx`;
      if (!sources.has(layoutFile)) {
        out.push(`${layoutFile}  is missing, so the ${tab} tab has no native header`);
      }
      const file = `src/app/(tabs)/${tab}/index.tsx`;
      if (!sources.has(file)) continue;
      out.push(
        ...linesMatching(
          file,
          sources.get(file),
          /style=\{(?:\[)?(?:styles|shared)\.(?:header|headerTitle|screenTitle)\b/
        )
      );
    }

    const layout = sources.get('src/app/_layout.tsx') ?? '';
    const screenOptions = layout.slice(layout.indexOf('<Stack'), layout.indexOf('<Stack.Screen'));
    if (/headerShown:\s*false/.test(screenOptions)) {
      out.push('src/app/_layout.tsx  turns the header off for the whole root stack');
    }

    return out;
  },
  fix: 'declare the header in SCREEN_HEADERS and let the native stack draw it',
};
