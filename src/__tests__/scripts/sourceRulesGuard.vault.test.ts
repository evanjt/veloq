import { fixture, removeFixtures, runRule, runRules, real } from '../__shared__/sourceRulesFixture';

describe('sourceRulesGuard', () => {
  /**
   * Scenario: each rule here was a Jest case in the app suite reading a source
   * file: a wait drawn as a static glyph, coverage hooks reading around their
   * subscription, a picker opening on a literal period, an insight card sending
   * the athlete to the tab they were on, a hand-rolled header, a label with no
   * bundled glyph stack, a ground token colouring text, disabled-grade ink on
   * live content, and a metrics row written from TypeScript beside the engine's.
   *
   * Expected behaviour: each rule fails the shape it names, passes the shape it
   * asks for, and fails when a file it names is gone.
   */

  afterAll(removeFixtures);

  describe('counted-translation', () => {
    it('fails a count joined to a bare translated noun', () => {
      const root = fixture({
        'src/features/routes/Count.tsx': "const label = `${n} ${t('routes.visits')}`;\n",
      });
      expect(runRule('counted-translation', root).status).toBe(1);
    });

    it('passes a count interpolated inside the translation', () => {
      const root = fixture({
        'src/features/routes/Count.tsx': "const label = t('routes.visitsCount', { count: n });\n",
      });
      expect(runRule('counted-translation', root).status).toBe(0);
    });

    it('fails adjacent JSX expressions', () => {
      const root = fixture({
        'src/app/Count.tsx': "<Text>{total} {t('routes.visits')}</Text>\n",
      });
      expect(runRule('counted-translation', root).status).toBe(1);
    });
  });

  describe('joined-translations', () => {
    it('fails two translations joined by a space', () => {
      const root = fixture({
        'src/features/garden/name.ts':
          "const name = `${t(`garden.season.${season}`)} ${t('garden.plant.fern')}`;\n",
      });
      const { status, output } = runRule('joined-translations', root);
      expect(status).toBe(1);
      expect(output).toContain('src/features/garden/name.ts:1');
    });

    it('fails two translations with nothing between them', () => {
      const root = fixture({
        'src/app/garden.tsx': "const label = `${t('garden.first')}${i18n.t('garden.second')}`;\n",
      });
      expect(runRule('joined-translations', root).status).toBe(1);
    });

    it('passes one phrase carrying its parts as placeholders', () => {
      const root = fixture({
        'src/features/garden/name.ts':
          "const name = t(`garden.name.${season}`, { plant: t('garden.plant.fern') });\n",
      });
      expect(runRule('joined-translations', root).status).toBe(0);
    });

    it('passes a translation beside a value, or two joined by punctuation', () => {
      const root = fixture({
        'src/features/garden/name.ts': [
          "const a = `${t('garden.height')} ${height}`;",
          "const b = `${t('garden.title')}: ${t('garden.status')}`;",
          '',
        ].join('\n'),
      });
      expect(runRule('joined-translations', root).status).toBe(0);
    });

    it('skips the test directories', () => {
      const root = fixture({
        'src/__tests__/garden.test.ts': "const n = `${t('garden.a')} ${t('garden.b')}`;\n",
        'src/features/garden/ok.ts': "export const ok = t('garden.a');\n",
      });
      expect(runRule('joined-translations', root).status).toBe(0);
    });
  });

  it('refuses a rule it does not know', () => {
    expect(runRule('everything', fixture({ 'src/a.ts': 'export {};\n' })).status).toBe(2);
  });

  describe('static-loading-glyph', () => {
    it('fails a wait drawn as the static loading glyph', () => {
      const root = fixture({
        'src/features/maps/Pending.tsx': '<MaterialCommunityIcons name="loading" size={16} />\n',
      });

      const { status, output } = runRule('static-loading-glyph', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/maps/Pending.tsx:1');
    });

    it('fails the still download glyph swapped in for an export wait', () => {
      const root = fixture({
        'src/features/maps/Export.tsx': "name={busy ? 'progress-download' : 'download'}\n",
      });

      const { status, output } = runRule('static-loading-glyph', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/maps/Export.tsx:1');
    });

    it('passes a spinner, and leaves the test tree alone', () => {
      const root = fixture({
        'src/features/maps/Pending.tsx': '<ActivityIndicator size="small" />\n',
        'src/__tests__/pending.test.tsx': '<MaterialCommunityIcons name="loading" />\n',
      });

      expect(runRule('static-loading-glyph', root).status).toBe(0);
    });
  });

  describe('chrome-glyphs', () => {
    it('fails a share or delete glyph drawn on the Material icon outside ChromeIcon', () => {
      const root = fixture({
        'src/features/kiln/Firing.tsx': [
          '<MaterialCommunityIcons name="trash-can-outline" size={16} />',
          '<MaterialCommunityIcons',
          "  name={glazed ? 'undo' : 'delete-outline'}",
          '/>',
          "<MaterialCommunityIcons name={'export-variant' as keyof typeof MaterialCommunityIcons.glyphMap} />",
          '',
        ].join('\n'),
      });

      const { status, output } = runRule('chrome-glyphs', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/kiln/Firing.tsx:1');
      expect(output).toContain('src/features/kiln/Firing.tsx:3');
      expect(output).toContain('src/features/kiln/Firing.tsx:5');
    });

    it('fails a menu entry carrying a share glyph of its own', () => {
      const root = fixture({
        'src/features/kiln/KilnMenu.tsx': "const entry = { key: 'send', icon: 'share-variant' };\n",
      });

      const { status, output } = runRule('chrome-glyphs', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/kiln/KilnMenu.tsx:1');
    });

    it('passes ChromeIcon itself, an action named delete, other glyphs and the test tree', () => {
      const root = fixture({
        'src/shared/ui/ChromeIcon.tsx':
          "const GLYPHS = { delete: { android: 'delete-outline' } };\n",
        'src/features/kiln/Firing.tsx': [
          "const action = { name: 'delete', label: t('common.delete') };",
          '<MaterialCommunityIcons name="leaf" size={16} />',
          '<ChromeIcon name="delete" size={16} color={ink} />',
          '',
        ].join('\n'),
        'src/__tests__/firing.test.tsx': '<MaterialCommunityIcons name="delete-outline" />\n',
      });

      expect(runRule('chrome-glyphs', root).status).toBe(0);
    });
  });

  describe('lone-spinner-in-padding', () => {
    const PADDED = [
      "import { View, StyleSheet, ActivityIndicator } from 'react-native';",
      "import { Spinner } from '@/shared/ui';",
      'export function Kiln({ busy }: { busy: boolean }) {',
      '  return busy ? (',
      '    <View style={styles.loadingContainer}>',
      '      <Spinner />',
      '    </View>',
      '  ) : (',
      '    <View style={[styles.waiting]}>',
      '      <ActivityIndicator size="small" />',
      '    </View>',
      '  );',
      '}',
      'const styles = StyleSheet.create({',
      '  loadingContainer: { padding: 24, alignItems: "center" },',
      '  waiting: { paddingVertical: 32, justifyContent: "center" },',
      '});',
    ].join('\n');

    it('fails a spinner that is the only child of a padding-only box', () => {
      const root = fixture({ 'src/features/kiln/Kiln.tsx': PADDED });

      const { status, output } = runRule('lone-spinner-in-padding', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/kiln/Kiln.tsx:5');
      expect(output).toContain('src/features/kiln/Kiln.tsx:9');
    });

    it('passes a box that is sized, a spinner with words beside it, and the test tree', () => {
      const root = fixture({
        'src/features/kiln/Glaze.tsx': [
          "import { View, Text, StyleSheet } from 'react-native';",
          "import { Spinner } from '@/shared/ui';",
          'export function Glaze() {',
          '  return (',
          '    <>',
          '      <View style={styles.centred}>',
          '        <Spinner />',
          '      </View>',
          '      <View style={styles.loadingContainer}>',
          '        <Spinner />',
          '        <Text>Firing</Text>',
          '      </View>',
          '    </>',
          '  );',
          '}',
          'const styles = StyleSheet.create({',
          '  centred: { flex: 1, alignItems: "center" },',
          '  loadingContainer: { padding: 24 },',
          '});',
        ].join('\n'),
        'src/__tests__/kiln.test.tsx': PADDED,
      });

      expect(runRule('lone-spinner-in-padding', root).status).toBe(0);
    });
  });

  describe('coverage-hooks-read', () => {
    const READS = {
      'src/shared/native/useRangeCoverage.ts':
        'const range = useEngineRead([read], () => read(id));\n',
      'src/shared/native/useLibraryCoverage.ts':
        'const library = useEngineRead([read], () => read());\n',
    };

    it('passes hooks that read through useEngineRead', () => {
      expect(runRule('coverage-hooks-read', fixture(READS)).status).toBe(0);
    });

    it('fails a hook keyed on a subscription trigger', () => {
      const root = fixture({
        ...READS,
        'src/shared/native/useLibraryCoverage.ts': [
          "const trigger = useEngineSubscription(['activities']);",
          'const library = useMemo(() => read(), [trigger]);',
        ].join('\n'),
      });

      const { status, output } = runRule('coverage-hooks-read', root);

      expect(status).toBe(1);
      expect(output).toContain('src/shared/native/useLibraryCoverage.ts:1');
      expect(output).toContain('does not read through useEngineRead');
    });

    it('fails when a hook it names is gone', () => {
      const root = fixture({
        'src/shared/native/useRangeCoverage.ts': READS['src/shared/native/useRangeCoverage.ts'],
      });

      const { status, output } = runRule('coverage-hooks-read', root);

      expect(status).toBe(1);
      expect(output).toContain('src/shared/native/useLibraryCoverage.ts  is named by this rule');
    });
  });

  describe('picker-default-period', () => {
    const OPENINGS = {
      'src/features/fitness/hooks/useFitnessWindow.ts':
        'const [r, setR] = useState<TimeRange>(entryRange ?? FITNESS_DEFAULT_PERIOD);\n',
      'src/features/routes/hooks/useSectionUIState.ts':
        'const [r, setR] = useState<SectionTimeRange>(DEFAULT_PERIOD);\n',
      'src/features/insights/components/StrengthTab.tsx':
        'const [p, setP] = useState<StrengthPeriod>(DEFAULT_PERIOD);\n',
      'src/features/maps/screens/MapScreen.tsx':
        'const [p, setP] = useState<MapPeriod>(DEFAULT_MAP_PERIOD);\n',
    };

    it('passes pickers that open on the shared constant', () => {
      expect(runRule('picker-default-period', fixture(OPENINGS)).status).toBe(0);
    });

    it('fails a picker that opens on a literal of its own', () => {
      const root = fixture({
        ...OPENINGS,
        'src/features/insights/components/StrengthTab.tsx':
          "const [p, setP] = useState<StrengthPeriod>('3m');\n",
      });

      const { status, output } = runRule('picker-default-period', root);

      expect(status).toBe(1);
      expect(output).toContain("src/features/insights/components/StrengthTab.tsx  opens on `'3m'`");
    });

    it('fails a literal fallback behind a handed-in range', () => {
      const root = fixture({
        ...OPENINGS,
        'src/features/fitness/hooks/useFitnessWindow.ts':
          "const [r, setR] = useState<TimeRange>(entryRange ?? '6m');\n",
      });

      expect(runRule('picker-default-period', root).status).toBe(1);
    });

    it('fails the fitness tab opening on the shared default rather than its own', () => {
      const root = fixture({
        ...OPENINGS,
        'src/features/fitness/hooks/useFitnessWindow.ts':
          'const [r, setR] = useState<TimeRange>(entryRange ?? DEFAULT_PERIOD);\n',
      });

      const { status, output } = runRule('picker-default-period', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/fitness/hooks/useFitnessWindow.ts  opens on');
    });

    it('fails the map opening on the shared period rather than its own', () => {
      const root = fixture({
        ...OPENINGS,
        'src/features/maps/screens/MapScreen.tsx':
          'const [p, setP] = useState<MapPeriod>(DEFAULT_PERIOD);\n',
      });

      expect(runRule('picker-default-period', root).output).toContain(
        'src/features/maps/screens/MapScreen.tsx'
      );
    });

    it('fails when a picker it names has no period state to read', () => {
      const root = fixture({
        ...OPENINGS,
        'src/features/insights/components/StrengthTab.tsx':
          'export const StrengthTab = () => null;\n',
      });

      expect(runRule('picker-default-period', root).output).toContain('has no period useState');
    });
  });

  describe('insight-targets', () => {
    it('fails a generator that targets the Insights tab', () => {
      const root = fixture({
        'src/features/insights/generators/periodComparison.ts':
          "return { id: 'x', navigationTarget: '/insights?tab=routes' };\n",
      });

      const { status, output } = runRule('insight-targets', root);

      expect(status).toBe(1);
      expect(output).toContain('periodComparison.ts  targets /insights?tab=routes');
    });

    it('passes a generator that opens the strength tab', () => {
      const root = fixture({
        'src/features/insights/generators/strength.ts':
          "return { id: 'x', navigationTarget: '/insights?tab=strength' };\n",
      });

      expect(runRule('insight-targets', root).status).toBe(0);
    });

    it('passes a generator that opens the window it is a picture of', () => {
      const root = fixture({
        'src/features/insights/generators/periodComparison.ts':
          "return { id: 'x', navigationTarget: '/fitness?range=1m' };\n",
      });

      expect(runRule('insight-targets', root).status).toBe(0);
    });
  });

  describe('the merged guard', () => {
    const TWO_VIOLATIONS = {
      'src/app/Count.tsx': "<Text>{total} {t('routes.visits')}</Text>\n",
      'src/app/Wait.tsx': '<Icon name="loading" />\n',
    };

    it('fails a tree with one violation of each of two rules and names both', () => {
      const { status, output } = runRules(
        ['counted-translation', 'static-loading-glyph'],
        fixture(TWO_VIOLATIONS)
      );

      expect(status).toBe(1);
      expect(output).toContain('lint:counted-translation');
      expect(output).toContain('lint:static-loading-glyph');
      expect(output).toContain('src/app/Count.tsx:1');
      expect(output).toContain('src/app/Wait.tsx:1');
    });

    it('names only the rule that failed', () => {
      const { status, output } = runRules(
        ['counted-translation', 'static-loading-glyph'],
        fixture({ 'src/app/Count.tsx': TWO_VIOLATIONS['src/app/Count.tsx'] })
      );

      expect(status).toBe(1);
      expect(output).toContain('lint:counted-translation');
      expect(output).not.toContain('lint:static-loading-glyph');
    });

    it('reads the index once and parses each file once however many rules read it', () => {
      const { output } = runRules(
        ['joined-translations', 'ground-token-text', 'dimmed-text', 'disabled-ink-content'],
        fixture({ 'src/app/Plain.tsx': 'export const a = 1;\n' }),
        ['--reads']
      );

      expect(output).toContain('index reads: 1');
      expect(output).toContain('files parsed more than once: 0');
    });

    it('passes a clean tree for the rules it was asked for', () => {
      const { status } = runRules(
        ['counted-translation', 'static-loading-glyph'],
        fixture({ 'src/app/Plain.tsx': 'export const a = 1;\n' })
      );

      expect(status).toBe(0);
    });

    it('refuses a rule it does not know', () => {
      const { status, output } = runRules(['no-such-rule'], fixture(TWO_VIOLATIONS));

      expect(status).toBe(2);
      expect(output).toContain('no-such-rule');
    });

    it('lists every rule with what it catches', () => {
      const { status, output } = runRules([], fixture(TWO_VIOLATIONS), ['--list']);

      expect(status).toBe(0);
      expect(output).toContain('lint:counted-translation');
      expect(output).toContain('lint:unused-i18n-keys');
      expect(output).toMatch(/lint:no-geocoding {2}\S/);
    });
  });
});

describe('sourceRulesDarkInkGuard', () => {
  /**
   * Scenario: the rules for dark counterparts, dimmed text, disabled-grade ink, the one-writer, one-library, one-back and one-field rules each fail the shape they name, pass the shape they ask for, and fail when a file they name is gone.
   */

  afterAll(removeFixtures);

  describe('dark-counterpart', () => {
    const FAMILIES = [
      'export const TOKEN_FAMILIES: Record<string, TokenFamily> = {',
      "  textPrimary: 'text',",
      "  actionLink: 'text',",
      "  sameInBoth: 'text',",
      "  surface: 'ground',",
      "  surfacePage: 'ground',",
      "  border: 'ground',",
      "  fill: 'mark',",
      '};',
    ].join('\n');
    const COLOURS = [
      'export const colors = { actionLink: "#2F6699", sameInBoth: "#111111", surface: "#FFF", surfacePage: "#FAFAFA", border: "#EEE", fill: "#123456" };',
      'export const darkColors = { actionLink: brand.blueLight, sameInBoth: "#111111", surface: "#000", surfacePage: "#0D0D0D", border: "#222", fill: "#654321" };',
    ].join('\n');

    const theme = {
      'src/theme/tokenFamilies.ts': FAMILIES,
      'src/theme/colors.ts': COLOURS,
    };

    it('fails a file that switches on isDark and draws text in the light value only', () => {
      const root = fixture({
        ...theme,
        'src/features/a/Tabs.tsx': [
          'const s = StyleSheet.create({ active: { color: colors.actionLink } });',
          'const Tabs = ({ isDark }) => <Text style={[s.active, isDark && s.dark]} />;',
        ].join('\n'),
      });

      const { status, output } = runRule('dark-counterpart', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/a/Tabs.tsx:1  draws colors.actionLink');
    });

    it('fails a ground or a border drawn in the light value only', () => {
      const root = fixture({
        ...theme,
        'src/features/a/Row.tsx': [
          'const s = StyleSheet.create({',
          '  row: { backgroundColor: colors.surfacePage, borderBottomColor: colors.border },',
          '});',
          'const Row = ({ isDark }) => <View style={[s.row, isDark && s.dark]} />;',
        ].join('\n'),
      });

      const { status, output } = runRule('dark-counterpart', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/a/Row.tsx:2  draws colors.surfacePage');
      expect(output).toContain('src/features/a/Row.tsx:2  draws colors.border');
    });

    it('passes a style whose dark sibling sets the same property', () => {
      const root = fixture({
        ...theme,
        'src/features/a/Pill.tsx': [
          'const s = StyleSheet.create({',
          '  pill: { backgroundColor: colors.surfacePage },',
          '  pillDark: { backgroundColor: darkColors.surfaceRaised },',
          '});',
          'const Pill = ({ isDark }) => <View style={[s.pill, isDark && s.pillDark]} />;',
        ].join('\n'),
      });

      expect(runRule('dark-counterpart', root).status).toBe(0);
    });

    it('fails a style whose dark sibling sets another property', () => {
      const root = fixture({
        ...theme,
        'src/features/a/Pill.tsx': [
          'const s = StyleSheet.create({',
          '  pill: { backgroundColor: colors.surface, borderColor: colors.border },',
          '  pillDark: { backgroundColor: darkColors.surface },',
          '});',
          'const Pill = ({ isDark }) => <View style={[s.pill, isDark && s.pillDark]} />;',
        ].join('\n'),
      });

      const { status, output } = runRule('dark-counterpart', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/a/Pill.tsx:2  draws colors.border');
    });

    it('leaves a token outside the watched list alone', () => {
      const root = fixture({
        ...theme,
        'src/features/a/Mark.tsx': [
          'const s = StyleSheet.create({ dot: { backgroundColor: colors.fill, borderColor: colors.surface } });',
          'const Mark = ({ isDark }) => <View style={s.dot} />;',
        ].join('\n'),
      });

      expect(runRule('dark-counterpart', root).status).toBe(0);
    });

    it('passes a file that also reads the dark value of the same token', () => {
      const root = fixture({
        ...theme,
        'src/features/a/Tabs.tsx': [
          'const s = StyleSheet.create({ active: { color: colors.actionLink } });',
          'const Tabs = ({ isDark }) => <Text style={[s.active, isDark && { color: darkColors.actionLink }]} />;',
        ].join('\n'),
      });

      expect(runRule('dark-counterpart', root).status).toBe(0);
    });

    it('passes a token whose dark value is the same, and a file with no dark branch', () => {
      const root = fixture({
        ...theme,
        'src/features/a/Same.tsx': [
          'const s = StyleSheet.create({ a: { color: colors.sameInBoth } });',
          'const A = ({ isDark }) => <Text style={s.a} />;',
        ].join('\n'),
        'src/features/a/Light.tsx':
          'const s = StyleSheet.create({ a: { color: colors.actionLink } });\n',
      });

      expect(runRule('dark-counterpart', root).status).toBe(0);
    });

    it.each([
      ['textSecondary', 'color'],
      ['errorText', 'color'],
      ['warningText', 'color'],
      ['surfacePage', 'backgroundColor'],
      ['border', 'borderColor'],
      ['border', 'borderBottomColor'],
    ])('refuses a light-only %s in a file that reads isDark', (token, property) => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': real('src/theme/tokenFamilies.ts'),
        'src/theme/colors.ts': real('src/theme/colors.ts'),
        'src/theme/colourTokens.generated.ts': real('src/theme/colourTokens.generated.ts'),
        'src/features/a/Panel.tsx': [
          `const s = StyleSheet.create({ a: { ${property}: colors.${token} } });`,
          'const Panel = ({ isDark }) => <Text style={[s.a, isDark && s.dark]} />;',
        ].join('\n'),
      });

      const { status, output } = runRule('dark-counterpart', root);

      expect(status).toBe(1);
      expect(output).toContain(`src/features/a/Panel.tsx:1  draws colors.${token}`);
    });

    it('reads the real tables', () => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': real('src/theme/tokenFamilies.ts'),
        'src/theme/colors.ts': real('src/theme/colors.ts'),
        'src/theme/colourTokens.generated.ts': real('src/theme/colourTokens.generated.ts'),
        'src/features/a/Tabs.tsx': [
          'const s = StyleSheet.create({ active: { color: colors.actionLink } });',
          'const Tabs = ({ isDark }) => <Text style={s.active} />;',
        ].join('\n'),
      });

      expect(runRule('dark-counterpart', root).status).toBe(1);
    });

    it('fails when the colour tables cannot be read', () => {
      const root = fixture({ 'src/features/a/Tabs.tsx': 'export {};\n' });

      expect(runRule('dark-counterpart', root).output).toContain('for this rule to read');
    });
  });

  describe('dimmed-text', () => {
    it('fails a style that sets a text colour and an opacity below 1', () => {
      const root = fixture({
        'src/features/a/Note.tsx':
          'const s = StyleSheet.create({ note: { color: colors.textSecondary, opacity: 0.7 } });\n',
      });

      const { status, output } = runRule('dimmed-text', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/a/Note.tsx:1  note');
    });

    it('fails a text colour built at an alpha, in a StyleSheet and inline', () => {
      const root = fixture({
        'src/features/a/Count.tsx': [
          'const s = StyleSheet.create({',
          '  count: { color: colorWithOpacity(ink.white, 0.7) },',
          '});',
          '<Text style={[s.count, { color: colorWithOpacity(colors.textPrimary, 0.6) }]} />',
        ].join('\n'),
      });

      const { status, output } = runRule('dimmed-text', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/a/Count.tsx:2  count');
      expect(output).toContain('src/features/a/Count.tsx:4  (inline)');
    });

    it('passes a full-strength text token, a dimmed fill, and a colour field outside a style', () => {
      const root = fixture({
        'src/features/a/Card.tsx': [
          'const s = StyleSheet.create({',
          '  label: { color: colors.textSecondary },',
          '  wash: { backgroundColor: colorWithOpacity(ink.black, 0.08), opacity: 0.5 },',
          '  shadow: { color: colors.textOnFill, textShadowColor: colorWithOpacity(ink.black, 0.6) },',
          '});',
          'const series = [{ color: colorWithOpacity(colors.textPrimary, 0.4) }];',
        ].join('\n'),
      });

      expect(runRule('dimmed-text', root).status).toBe(0);
    });

    it('passes the text of a disabled control, which WCAG exempts', () => {
      const root = fixture({
        'src/features/a/Row.tsx':
          'const s = StyleSheet.create({ labelDisabled: { color: colors.textPrimary, opacity: 0.4 } });\n',
      });

      expect(runRule('dimmed-text', root).status).toBe(0);
    });

    it('fails a measured entry whose style has stopped dimming, so the measurement cannot go stale', () => {
      const root = fixture({
        'src/shared/ui/DetailHero.tsx':
          'const s = StyleSheet.create({ statDivider: { color: colors.textPrimary } });\n',
      });

      const { status, output } = runRule('dimmed-text', root);

      expect(status).toBe(1);
      expect(output).toContain('statDivider no longer dims');
    });
  });

  describe('disabled-ink-content', () => {
    const rule = (body: string) =>
      runRule('disabled-ink-content', fixture({ 'src/features/a/Row.tsx': body }));

    it('fails the disabled ink on a Text with no disabled branch', () => {
      const result = rule(
        'const s = StyleSheet.create({ hint: { color: colors.textDisabled } });\n'
      );

      expect(result.status).toBe(1);
      expect(result.output).toContain('src/features/a/Row.tsx:1');
    });

    it('passes the same ink inside a branch on a disabled state', () => {
      expect(
        rule(
          [
            'const s = StyleSheet.create({ label: { color: colors.textSecondary } });',
            'const Row = ({ disabled }) => (',
            '  <Text style={[s.label, { color: disabled ? colors.textDisabled : colors.textSecondary }]} />',
            ');',
          ].join('\n')
        ).status
      ).toBe(0);
    });

    it('fails the disabled ink on the side of the branch taken when enabled', () => {
      expect(
        rule(
          'const I = ({ disabled }) => <Icon color={disabled ? colors.textSecondary : colors.textDisabled} />;\n'
        ).status
      ).toBe(1);
      expect(
        rule(
          'const I = ({ disabled }) => <Icon color={!disabled ? colors.textDisabled : colors.textSecondary} />;\n'
        ).status
      ).toBe(1);
    });

    it('passes a style keyed on a disabled state and a guard on the disabled flag', () => {
      expect(
        rule(
          [
            'const s = StyleSheet.create({ labelDisabled: { color: colors.textDisabled } });',
            'const Row = ({ isDisabled }) => <Text style={[isDisabled && { color: darkColors.textDisabled }]} />;',
          ].join('\n')
        ).status
      ).toBe(0);
    });

    it('fails a line token drawn as an icon in either theme', () => {
      expect(
        rule(
          'const I = ({ isDark }) => <Icon color={isDark ? darkColors.border : colors.border} />;\n'
        ).status
      ).toBe(1);
    });

    it('passes a line token as a border and a fill, and leaves the test tree alone', () => {
      const root = fixture({
        'src/features/a/Row.tsx': [
          'const s = StyleSheet.create({ row: { borderColor: colors.border, backgroundColor: colors.border } });',
          'const series = { color: colors.textDisabled };',
        ].join('\n'),
        'src/features/a/__tests__/Row.test.tsx': '<Icon color={colors.textDisabled} />;\n',
      });

      expect(runRule('disabled-ink-content', root).status).toBe(0);
    });
  });

  describe('metrics-one-writer', () => {
    it('fails a metrics write from the background insight task', () => {
      const root = fixture({
        'src/features/insights/backgroundInsightTask.ts': [
          'engine.setActivityMetrics([buildRow(activity)]);',
        ].join('\n'),
      });

      const { status, output } = runRule('metrics-one-writer', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/insights/backgroundInsightTask.ts:1');
    });

    it('fails a write through the raw binding or a destructured writer', () => {
      const root = fixture({
        'src/shared/a.ts': 'engine.activities().setMetrics(rows);\n',
        'src/shared/b.ts': 'const { setActivityMetricsExtended } = engine;\n',
      });

      const { output } = runRule('metrics-one-writer', root);

      expect(output).toContain('src/shared/a.ts:1');
      expect(output).toContain('src/shared/b.ts:1');
    });

    it('passes the real background insight task, a comment and the test tree', () => {
      const root = fixture({
        'src/features/insights/backgroundInsightTask.ts': real(
          'src/features/insights/backgroundInsightTask.ts'
        ),
        'src/__tests__/fetcher.test.ts': 'engine.setActivityMetrics([]);\n',
        'src/shared/c.ts': '// setActivityMetrics is the engine writer\n',
      });

      expect(runRule('metrics-one-writer', root).status).toBe(0);
    });
  });

  describe('one-library-open', () => {
    const OWNER = 'src/shared/storage/routeDbLocation.ts';
    const OWNED = { [OWNER]: 'return engine.initWithPath(dbPath);\n' };

    it('fails an engine open beside the owner', () => {
      const root = fixture({
        ...OWNED,
        'src/app/signIn.tsx': 'if (engine.initWithPath(dbPath)) start();\n',
      });

      const { status, output } = runRule('one-library-open', root);

      expect(status).toBe(1);
      expect(output).toContain('src/app/signIn.tsx:1');
    });

    it('passes the owner, a comment and the test tree', () => {
      const root = fixture({
        ...OWNED,
        'src/shared/a.ts': '// `engine.initWithPath(` is the raw open\n',
        'src/__tests__/a.test.ts': 'client.initWithPath(DB);\n',
      });

      expect(runRule('one-library-open', root).status).toBe(0);
    });

    it('fails when the owner is gone', () => {
      const { status } = runRule('one-library-open', fixture({ 'src/a.ts': 'export {};\n' }));

      expect(status).toBe(1);
    });
  });

  describe('one-back', () => {
    const OWNER = 'src/shared/app/navigation.ts';
    const OWNED = {
      [OWNER]: "if (router.canGoBack()) router.back();\nelse router.replace('/');\n",
    };

    it('fails a bare pop beside the owner, called or passed', () => {
      const root = fixture({
        ...OWNED,
        'src/app/kiln.tsx': 'onDone: () => router.back(),\n',
        'src/features/glaze/Sheet.tsx': '<Sheet onClose={router.back} />\n',
      });

      const { status, output } = runRule('one-back', root);

      expect(status).toBe(1);
      expect(output).toContain('src/app/kiln.tsx:1');
      expect(output).toContain('src/features/glaze/Sheet.tsx:1');
    });

    it('passes the owner, a comment, a caller of goBack and the test tree', () => {
      const root = fixture({
        ...OWNED,
        'src/shared/a.ts': '// `router.back()` on a root screen does nothing\n',
        'src/app/kiln.tsx': 'onDone: () => goBack(),\n',
        'src/__tests__/a.test.ts': 'expect(router.back).toHaveBeenCalled();\n',
      });

      expect(runRule('one-back', root).status).toBe(0);
    });

    it('fails when the owner is gone', () => {
      const { status } = runRule('one-back', fixture({ 'src/a.ts': 'export {};\n' }));

      expect(status).toBe(1);
    });
  });

  describe('one-text-field', () => {
    it('passes when both owners exist', () => {
      const root = fixture({
        'src/shared/ui/TextField.tsx': 'export {};\n',
        'src/shared/ui/SearchBar.tsx': 'export {};\n',
      });

      expect(runRule('one-text-field', root).status).toBe(0);
    });

    it('fails when an owner is gone, naming it', () => {
      const { status, output } = runRule(
        'one-text-field',
        fixture({ 'src/shared/ui/TextField.tsx': 'export {};\n' })
      );

      expect(status).toBe(1);
      expect(output).toContain('src/shared/ui/SearchBar.tsx');
    });
  });
});

describe('sourceRulesHeaderGroundGuard', () => {
  /**
   * Scenario: the rules for the native header, the glyph stacks and the ground token colouring text each fail the shape they name, pass the shape they ask for, and fail when a file they name is gone.
   */

  afterAll(removeFixtures);

  describe('native-header', () => {
    const CLEAN = {
      'src/shared/app/screenHeaders.ts': [
        'export const SCREEN_HEADERS: Record<string, ScreenHeader | null> = {',
        "  '(tabs)': null,",
        "  about: { titleKey: 'about.title' },",
        "  'best-efforts': { titleKey: 'bestEffortsScreen.title' },",
        '};',
        'export const TAB_HEADERS: Record<string, ScreenHeader | null> = {',
        "  stopwatch: { titleKey: 'stopwatch.title' },",
        '  compass: null,',
        '};',
      ].join('\n'),
      'src/app/_layout.tsx': [
        '<Stack screenOptions={{ animation: "default" }}>',
        '  <Stack.Screen name="about" />',
        '</Stack>',
      ].join('\n'),
      'src/app/about.tsx': '<View style={styles.container} />\n',
      'src/app/best-efforts/index.tsx': '<View style={styles.container} />\n',
      'src/app/(tabs)/compass.tsx': '<View style={styles.header} />\n',
      'src/app/(tabs)/stopwatch/_layout.tsx':
        'export default () => <TabStack tab="stopwatch" />;\n',
      'src/app/(tabs)/stopwatch/index.tsx': '<View style={styles.headerActions} />\n',
    };

    it('passes screens that take the native header, and a headerless tab that draws its own row', () => {
      expect(runRule('native-header', fixture(CLEAN)).status).toBe(0);
    });

    it('reads the real header table', () => {
      const root = fixture({
        ...CLEAN,
        'src/shared/app/screenHeaders.ts': real('src/shared/app/screenHeaders.ts'),
        'src/app/about.tsx': '<View style={[styles.header, { gap: 4 }]} />\n',
      });

      expect(runRule('native-header', root).output).toContain('src/app/about.tsx:1');
    });

    it('fails a hand-rolled back button anywhere under src/app', () => {
      const root = fixture({
        ...CLEAN,
        'src/app/(tabs)/index.tsx': '<TouchableOpacity style={styles.backButton} />\n',
      });

      const { status, output } = runRule('native-header', root);

      expect(status).toBe(1);
      expect(output).toContain('src/app/(tabs)/index.tsx:1');
    });

    it('fails a header row on a screen that takes the native one, as a file or an index', () => {
      const root = fixture({
        ...CLEAN,
        'src/app/best-efforts/index.tsx': '<View style={shared.header} />\n',
      });

      expect(runRule('native-header', root).output).toContain('src/app/best-efforts/index.tsx:1');
    });

    it('fails the header turned off for the whole root stack', () => {
      const root = fixture({
        ...CLEAN,
        'src/app/_layout.tsx': [
          '<Stack screenOptions={{ headerShown: false }}>',
          '  <Stack.Screen name="about" />',
          '</Stack>',
        ].join('\n'),
      });

      expect(runRule('native-header', root).output).toContain('whole root stack');
    });

    it('fails a hand-rolled back button under the shared ui and the features', () => {
      for (const file of ['src/shared/ui/Hero.tsx', 'src/features/strength/components/Body.tsx']) {
        const root = fixture({
          ...CLEAN,
          [file]: '<TouchableOpacity style={styles.backButton} />\n',
        });

        const { status, output } = runRule('native-header', root);

        expect(status).toBe(1);
        expect(output).toContain(`${file}:1`);
      }
    });

    it('fails an arrow-left icon button drawn by a screen under src/app', () => {
      const root = fixture({
        ...CLEAN,
        'src/app/about.tsx': '<IconButton icon="arrow-left" onPress={back} />\n',
      });

      expect(runRule('native-header', root).output).toContain('src/app/about.tsx:1');
    });

    it('fails a headered tab root that has no stack of its own', () => {
      const { 'src/app/(tabs)/stopwatch/_layout.tsx': _gone, ...rest } = CLEAN;

      const { status, output } = runRule('native-header', fixture(rest));

      expect(status).toBe(1);
      expect(output).toContain('src/app/(tabs)/stopwatch/_layout.tsx  is missing');
    });

    it('fails a title row drawn on a headered tab root', () => {
      const root = fixture({
        ...CLEAN,
        'src/app/(tabs)/stopwatch/index.tsx': '<Text style={shared.screenTitle} />\n',
      });

      expect(runRule('native-header', root).output).toContain(
        'src/app/(tabs)/stopwatch/index.tsx:1'
      );
    });

    it('fails a header table with no tab table to read', () => {
      const root = fixture({
        ...CLEAN,
        'src/shared/app/screenHeaders.ts':
          "export const SCREEN_HEADERS = { about: { titleKey: 'a' } };\n",
      });

      expect(runRule('native-header', root).output).toContain('has no TAB_HEADERS object');
    });

    it('fails a back glyph drawn under the features and the shared ui', () => {
      for (const [file, line] of [
        [
          'src/features/garden/components/BedHeader.tsx',
          '<Icon name="arrow-left" onPress={back} />',
        ],
        ['src/shared/ui/Hero.tsx', "<IconButton icon='chevron-left' onPress={back} />"],
        ['src/features/garden/components/Plot.tsx', '<Icon name="arrow-back" onPress={back} />'],
      ]) {
        const root = fixture({ ...CLEAN, [file]: `${line}\n` });

        const { status, output } = runRule('native-header', root);

        expect(status).toBe(1);
        expect(output).toContain(`${file}:1`);
      }
    });

    it('passes a glyph that points somewhere other than back in a file listed for it', () => {
      const root = fixture({
        ...CLEAN,
        'src/features/routes/components/SectionTrimOverlay.tsx':
          '<MaterialCommunityIcons name="chevron-left" size={16} />\n',
      });

      expect(runRule('native-header', root).status).toBe(0);
    });

    it('fails a back glyph in a listed file that is not the glyph it is listed for', () => {
      const root = fixture({
        ...CLEAN,
        'src/features/routes/components/SectionTrimOverlay.tsx':
          '<MaterialCommunityIcons name="arrow-left" size={24} />\n',
      });

      expect(runRule('native-header', root).output).toContain(
        'src/features/routes/components/SectionTrimOverlay.tsx:1'
      );
    });

    it('fails a header table it cannot read a route out of', () => {
      const root = fixture({
        ...CLEAN,
        'src/shared/app/screenHeaders.ts': "export const SCREEN_HEADERS = { '(tabs)': null };\n",
      });

      expect(runRule('native-header', root).output).toContain('names no route that takes a header');
    });
  });

  describe('glyph-stacks', () => {
    const LABELLED =
      "layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'] }\n";
    const SCRIPTS = {
      'src/features/maps/lib/activityMapLayerSpecs.ts': LABELLED,
      'src/features/maps/lib/regionalMapLayerSpecs.ts': LABELLED,
    };

    it('passes a text-field with a text-font beside it', () => {
      expect(runRule('glyph-stacks', fixture(SCRIPTS)).status).toBe(0);
    });

    it('fails a text-field with no text-font', () => {
      const root = fixture({
        ...SCRIPTS,
        'src/features/maps/lib/regionalMapLayerSpecs.ts': `${LABELLED}layout: { 'text-field': 'x' }\n`,
      });

      const { status, output } = runRule('glyph-stacks', root);

      expect(status).toBe(1);
      expect(output).toContain('regionalMapLayerSpecs.ts  names 2 text-field and 1 text-font');
    });

    it('passes a script that draws only icons', () => {
      const root = fixture({
        ...SCRIPTS,
        'src/features/maps/lib/regionalMapLayerSpecs.ts': '\n',
      });

      expect(runRule('glyph-stacks', root).status).toBe(0);
    });

    it('fails when no script labels anything, so the rule reads nothing', () => {
      const root = fixture({
        'src/features/maps/lib/activityMapLayerSpecs.ts': '\n',
        'src/features/maps/lib/regionalMapLayerSpecs.ts': '\n',
      });

      const { status, output } = runRule('glyph-stacks', root);

      expect(status).toBe(1);
      expect(output).toContain('have no text-field');
    });
  });

  describe('ground-token-text', () => {
    const FAMILIES = [
      'export const TOKEN_FAMILIES: Record<string, TokenFamily> = {',
      "  textPrimary: 'text',",
      "  surface: 'ground',",
      "  chartGreen: 'ground',",
      "  actionPrimary: 'ground',",
      "  actionLink: 'text',",
      '};',
      'export const BRAND_FAMILIES: Record<string, TokenFamily> = {',
      "  blue550: 'mark',",
      "  blue600: 'mark',",
      "  gold: 'mark',",
      '};',
    ].join('\n');

    it('fails a ground token in a StyleSheet colour, and passes its text variant', () => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': FAMILIES,
        'src/features/a/Link.tsx':
          'const s = StyleSheet.create({ link: { color: colors.actionPrimary }, ok: { color: colors.actionLink } });\n',
      });

      const { status, output } = runRule('ground-token-text', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/a/Link.tsx  colours text with colors.actionPrimary');
      expect(output).not.toContain('actionLink');
    });

    it('fails a ground token in a StyleSheet colour', () => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': FAMILIES,
        'src/features/a/Card.tsx':
          'const s = StyleSheet.create({ label: { color: colors.surface } });\n',
      });

      const { status, output } = runRule('ground-token-text', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/a/Card.tsx  colours text with colors.surface');
    });

    it('fails a chart ground and a sport colour in an inline style', () => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': FAMILIES,
        'src/features/a/Chip.tsx': [
          '<Text style={{ color: chartColors.green }} />',
          '<Text style={{ color: sportMarkColour(sport, isDark) }} />',
        ].join('\n'),
      });

      const { output } = runRule('ground-token-text', root);

      expect(output).toContain('chartColors.green');
      expect(output).toContain('sportMarkColour()');
    });

    it('fails a series hue read from a metric config as a text colour across lines', () => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': FAMILIES,
        'src/features/a/Row.tsx': [
          '<Text',
          '  style={[',
          '    styles.value,',
          '    selected ? { color: metric.color } : null,',
          '  ]}',
          '/>',
        ].join('\n'),
      });

      const { status, output } = runRule('ground-token-text', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/a/Row.tsx  colours text with metric.color');
    });

    it('fails a map palette or data ramp hue drawn as text, directly or through a local', () => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': FAMILIES,
        'src/features/a/Badge.tsx': '<Text style={{ color: sectionPalette[i] }} />\n',
        'src/features/a/Card.tsx': [
          'const numberColor = sectionPalette[slot];',
          '<Text style={[styles.number, { color: numberColor }]} />',
        ].join('\n'),
        'src/features/a/Effort.tsx': [
          'function effortHue(value: number): string {',
          '  return sequentialRamp[Math.floor(value / 2)];',
          '}',
          '<Text style={[styles.value, { color: effortHue(value) }]} />',
        ].join('\n'),
      });

      const { status, output } = runRule('ground-token-text', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/a/Badge.tsx  colours text with sectionPalette[]');
      expect(output).toContain('src/features/a/Card.tsx  colours text with sectionPalette[]');
      expect(output).toContain('src/features/a/Effort.tsx  colours text with sequentialRamp[]');
    });

    it('passes a map palette or data ramp hue drawn as a fill', () => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': FAMILIES,
        'src/features/a/Card.tsx': [
          'const numberColor = sectionPalette[slot];',
          'function effortHue(value: number): string {',
          '  return sequentialRamp[Math.floor(value / 2)];',
          '}',
          '<View style={[styles.disc, { backgroundColor: numberColor }]} />',
          '<View style={[styles.thumb, { backgroundColor: effortHue(value) }]} />',
        ].join('\n'),
      });

      expect(runRule('ground-token-text', root).status).toBe(0);
    });

    it('passes a text token, a ground as a fill, and a colour field outside a style', () => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': FAMILIES,
        'src/features/a/Card.tsx': [
          'const s = StyleSheet.create({ label: { color: colors.textPrimary, backgroundColor: colors.surface } });',
          'const dots = [{ color: colors.surface }];',
        ].join('\n'),
      });

      expect(runRule('ground-token-text', root).status).toBe(0);
    });

    it('fails a brand hue and a sport mark colour drawn as text', () => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': FAMILIES,
        'src/features/a/Banner.tsx': [
          'const s = StyleSheet.create({ pr: { color: brand.blue600 } });',
          '<Text style={{ color: brand.gold }} />',
          '<Text style={[s.pill, { color: sportMarkColour(group, isDark) }]} />',
        ].join('\n'),
      });

      const { status, output } = runRule('ground-token-text', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/a/Banner.tsx  colours text with brand.blue600');
      expect(output).toContain('src/features/a/Banner.tsx  colours text with brand.gold');
      expect(output).toContain('src/features/a/Banner.tsx  colours text with sportMarkColour()');
    });

    it('reads both arms of a conditional colour', () => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': FAMILIES,
        'src/features/a/Row.tsx': [
          '<Text style={[s.row, { color: isSelected ? brand.blue550 : textPrimary }]} />',
          '<Text style={{ color: isDark ? darkColors.textPrimary : colors.chartGreen }} />',
        ].join('\n'),
      });

      const { status, output } = runRule('ground-token-text', root);

      expect(status).toBe(1);
      expect(output).toContain('src/features/a/Row.tsx  colours text with brand.blue550');
      expect(output).toContain('src/features/a/Row.tsx  colours text with colors.chartGreen');
      expect(output).not.toContain('textPrimary');
    });

    it('fails a brand key the table does not classify', () => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': FAMILIES,
        'src/features/a/New.tsx': '<Text style={{ color: brand.blueLight }} />\n',
      });

      expect(runRule('ground-token-text', root).output).toContain(
        'colours text with brand.blueLight'
      );
    });

    it('passes a brand hue as a fill or an icon, a sport mark as an icon, and a themed text token', () => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': FAMILIES,
        'src/features/a/Chip.tsx': [
          'const s = StyleSheet.create({ badge: { backgroundColor: brand.gold, borderColor: brand.blue550 } });',
          '<Icon name="trophy" color={brand.gold} style={s.icon} />',
          '<Icon name="bike" color={sportMarkColour(group, isDark)} />',
          '<Text style={{ color: isDark ? darkColors.actionLink : colors.actionLink }} />',
        ].join('\n'),
      });

      expect(runRule('ground-token-text', root).status).toBe(0);
    });

    it('reads the real brand table', () => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': real('src/theme/tokenFamilies.ts'),
        'src/features/a/Banner.tsx': '<Text style={{ color: brand.gold }} />\n',
      });

      expect(runRule('ground-token-text', root).output).toContain('colours text with brand.gold');
    });

    it('reads the real family table', () => {
      const root = fixture({
        'src/theme/tokenFamilies.ts': real('src/theme/tokenFamilies.ts'),
        'src/features/a/Card.tsx':
          'const s = StyleSheet.create({ label: { color: colors.surface } });\n',
      });

      expect(runRule('ground-token-text', root).status).toBe(1);
    });

    it('fails when the family table cannot be read', () => {
      const root = fixture({ 'src/features/a/Card.tsx': 'export {};\n' });

      expect(runRule('ground-token-text', root).output).toContain('has no TOKEN_FAMILIES');
    });
  });
});

describe('sourceRulesConnectGuard', () => {
  /**
   * Scenario: a filter chip drawn from the kit's Button shares a variant with the page actions,
   * and a connect page writes role="alert" itself, so its refusal is drawn as plain text.
   *
   * Expected behaviour: each rule fails the shape it names, passes the kit and a choice drawn
   * from its own element, and fails when a file it names is gone.
   */

  afterAll(removeFixtures);

  describe('connect-toggle-controls', () => {
    it('fails a chip drawn from the kit Button, and names the file', () => {
      const root = fixture({
        'web/connect/ui/Chip.tsx':
          "import { Button } from './Button';\nexport const C = () => <Button />;\n",
        'web/connect/ui/SegmentedControl.tsx':
          'export const S = () => <div role="radiogroup" />;\n',
      });

      const { status, output } = runRule('connect-toggle-controls', root);

      expect(status).toBe(1);
      expect(output).toContain('web/connect/ui/Chip.tsx');
    });

    it('passes a chip and a segment drawn from their own elements', () => {
      const root = fixture({
        'web/connect/ui/Chip.tsx': 'export const C = () => <button role="radio" />;\n',
        'web/connect/ui/SegmentedControl.tsx':
          'export const S = () => <div role="radiogroup" />;\n',
      });

      expect(runRule('connect-toggle-controls', root).status).toBe(0);
    });

    it('fails when a chip file is gone, so a pass is not an empty run', () => {
      const root = fixture({
        'web/connect/ui/SegmentedControl.tsx':
          'export const S = () => <div role="radiogroup" />;\n',
      });

      const { status, output } = runRule('connect-toggle-controls', root);

      expect(status).toBe(1);
      expect(output).toContain('web/connect/ui/Chip.tsx');
    });
  });

  describe('connect-alert-owner', () => {
    it('fails a page that writes role="alert" itself, and names the line', () => {
      const root = fixture({
        'web/connect/pages/Save.tsx': 'export const Save = () => <p role="alert">x</p>;\n',
      });

      const { status, output } = runRule('connect-alert-owner', root);

      expect(status).toBe(1);
      expect(output).toContain('web/connect/pages/Save.tsx:1');
    });

    it('passes the kit Alert, which draws the alert for the page', () => {
      const root = fixture({
        'web/connect/ui/Alert.tsx': 'export const A = () => <p role="alert">x</p>;\n',
        'web/connect/pages/Home.tsx': 'export const H = () => <Alert>x</Alert>;\n',
      });

      expect(runRule('connect-alert-owner', root).status).toBe(0);
    });
  });
});
