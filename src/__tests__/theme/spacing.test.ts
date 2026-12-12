import { spacing, MIN_TAP_TARGET, controlHeight } from '@/theme/spacing';
import { lintSource } from '../__shared__/lintSource';
import { iconSize, typography, floatingLayers, layers } from '@/theme';

type Platform = 'ios' | 'android';

function load(os: Platform) {
  let theme: typeof import('@/theme/tapTarget') | undefined;
  jest.isolateModules(() => {
    require('react-native').Platform.OS = os;
    theme = require('@/theme/tapTarget');
  });
  if (!theme) throw new Error('tapTarget did not load');
  return theme;
}

function hitAreas(os: Platform, drawn: number, gap: number) {
  const { slopToMinTapTarget } = load(os);
  const slop = slopToMinTapTarget(drawn, drawn);
  const first = { left: -slop.left, right: drawn + slop.right };
  const secondLeft = drawn + gap;
  const second = { left: secondLeft - slop.left, right: secondLeft + drawn + slop.right };
  return { first, second };
}

const SQUARES = [controlHeight.chip, controlHeight.buttonSm, controlHeight.button];

function lint(source: string, filename = 'src/spacingLintFixture.ts'): Promise<string> {
  return lintSource(source, filename);
}

vaultDescribe('spacingScale', () => {
  /**
   * Scenario: a second set of names for values already on the spacing ladder lets
   * a gap drift off the ladder under a name nothing else reads.
   *
   * Expected behaviour: the spacing scale is one flat ladder, every rung a number
   * under one name, ascending in the order it is declared.
   */

  describe('the spacing scale', () => {
    it('has no sub-scale, only numeric rungs', () => {
      for (const [name, value] of Object.entries(spacing)) {
        expect([name, typeof value]).toEqual([name, 'number']);
      }
    });

    it('names each value once, in ascending order', () => {
      const values = Object.values(spacing) as number[];
      expect(new Set(values).size).toBe(values.length);
      expect([...values].sort((a, b) => a - b)).toEqual(values);
    });
  });
});

vaultDescribe('targetGap', () => {
  /**
   * Scenario: two icon-only buttons sit side by side, each drawn in its square
   * and lifted to the platform minimum by hit slop on both axes.
   *
   * Expected behaviour: at the gap the theme gives for that square, the two hit
   * areas never overlap on either platform, and the drawn edges keep at least
   * `spacing.sm` apart.
   */

  // tapTarget reads the platform once, when it loads, from its own registry.

  // The horizontal reach of two squares `drawn` wide laid `gap` apart, from the
  // first one's left drawn edge.

  describe.each<Platform>(['ios', 'android'])('gapBetweenTargets on %s', (os) => {
    it('reads that platform minimum', () => {
      expect(load(os).minTapTarget).toBe(MIN_TAP_TARGET[os]);
    });

    it.each(SQUARES)('keeps two %i squares from overlapping', (drawn) => {
      const gap = load(os).gapBetweenTargets(drawn);
      const { first, second } = hitAreas(os, drawn, gap);
      expect(first.right).toBeLessThanOrEqual(second.left);
      expect(gap).toBeGreaterThanOrEqual(spacing.sm);
    });

    it('gives nothing past spacing.sm to a square already at the minimum', () => {
      const { gapBetweenTargets, minTapTarget } = load(os);
      expect(gapBetweenTargets(minTapTarget)).toBe(spacing.sm);
    });
  });

  describe('the gap a row of icon buttons used to take', () => {
    it('overlaps two button squares on Android', () => {
      const { first, second } = hitAreas('android', controlHeight.button, spacing.xs);
      expect(first.right).toBeGreaterThan(second.left);
    });
  });
});

vaultDescribe('spacingLint', () => {
  /**
   * Scenario: 493 paddings, margins and gaps were literals beside 1,758 token
   * references, and nothing stopped the next one.
   *
   * Expected behaviour: a raw spacing literal fails the lint, a token passes, a
   * zero passes because it is not a rung, and a negative literal fails too.
   */

  describe('the spacing lint', () => {
    it('refuses a raw padding, margin and gap', async () => {
      expect(await lint('export const s = { card: { padding: 10 } };\n')).toContain('Raw spacing');
      expect(await lint('export const s = { card: { marginTop: 3 } };\n')).toContain('Raw spacing');
      expect(await lint('export const s = { row: { gap: 12 } };\n')).toContain('Raw spacing');
    });

    it('refuses a negative one', async () => {
      expect(await lint('export const s = { pull: { marginLeft: -2 } };\n')).toContain(
        'Raw negative spacing'
      );
    });

    it('lets a zero through, since it is not a rung', async () => {
      expect(
        await lint('export const s = { flush: { padding: 0, marginTop: 0 } };\n')
      ).not.toContain('Raw');
    });

    it('accepts a token and its negative', async () => {
      const source =
        "import { spacing } from '@/theme';\nexport const s = { card: { padding: spacing.sm, marginLeft: -spacing.xxs } };\n";
      expect(await lint(source)).not.toContain('Raw');
    });

    it('says nothing about a property that merely starts with padding', async () => {
      expect(await lint('export const region = { paddingKm: 25 };\n')).not.toContain('Raw');
    });

    it('refuses arithmetic between a spacing token and a number or another token', async () => {
      const prefix = "import { spacing } from '@/theme';\n";
      expect(await lint(`${prefix}export const s = { padding: spacing.sm + 2 };\n`)).toContain(
        'Spacing arithmetic'
      );
      expect(await lint(`${prefix}export const s = { marginLeft: 18 + spacing.sm };\n`)).toContain(
        'Spacing arithmetic'
      );
      expect(await lint(`${prefix}export const s = { gap: spacing.sm + spacing.xs };\n`)).toContain(
        'Spacing arithmetic'
      );
      expect(await lint(`${prefix}export const s = { padding: spacing.xs / 2 };\n`)).toContain(
        'Spacing arithmetic'
      );
    });

    it('refuses conditional raw spacing in a component and a theme style module', async () => {
      const source = 'export const s = { padding: true ? 10 : 14 };\n';
      expect(await lint(source, 'src/features/spacingLintFixture.tsx')).toContain('Raw spacing');
      expect(await lint(source, 'src/theme/spacingLintFixture.ts')).toContain('Raw spacing');
    });

    it('refuses spacing arithmetic nested inside a larger expression or a conditional', async () => {
      const prefix = "import { spacing } from '@/theme';\nconst W = 20;\n";
      for (const value of [
        'W + spacing.sm * 2',
        'spacing.sm + 2 + 0',
        '0 + spacing.sm + 2',
        'true ? spacing.sm + 2 : 0',
      ]) {
        expect(await lint(`${prefix}export const s = { paddingLeft: ${value} };\n`)).toContain(
          'Spacing arithmetic'
        );
      }
    });

    it('lets a token plus a named constant through', async () => {
      const source =
        "import { spacing } from '@/theme';\nconst W = 20;\nexport const s = { paddingLeft: W + spacing.md };\n";
      expect(await lint(source)).not.toContain('Spacing arithmetic');
    });
  });
});

vaultDescribe('radiusScale', () => {
  /**
   * Scenario: a raw radius or hex literal in a stylesheet module bypasses the tokens.
   *
   * Expected behaviour: the lint that keeps a new literal off the scale actually fires.
   */

  describe('the radius lint', () => {
    // In process, under a name the rule's `src/**` glob matches, so no file is
    // written into `src/` for a whole-tree gate in another worker to catch half-there.
    function lint(source: string, filename = 'src/radiusLintFixture.ts'): Promise<string> {
      return lintSource(source, filename);
    }

    it('refuses a raw radius in a plain stylesheet module', async () => {
      expect(await lint('export const s = { card: { borderRadius: 10 } };\n')).toContain(
        'Raw border radius'
      );
    });

    it('refuses a fractional one, which is how a circle was written', async () => {
      expect(await lint('export const s = { dot: { borderRadius: 2.5 } };\n')).toContain(
        'Raw border radius'
      );
    });

    it('accepts a token', async () => {
      const source =
        "import { layout } from '@/theme';\nexport const s = { card: { borderRadius: layout.borderRadiusMd } };\n";
      expect(await lint(source)).not.toContain('Raw border radius');
    });

    it('refuses a radius set from a spacing token, and accepts a radius token', async () => {
      const spacingSource =
        "import { spacing } from '@/theme';\nexport const s = { chip: { borderRadius: spacing.xsPlus } };\n";
      expect(await lint(spacingSource)).toContain('Raw border radius');
      const cornerSource =
        "import { spacing } from '@/theme';\nexport const s = { sheet: { borderTopLeftRadius: spacing.md } };\n";
      expect(await lint(cornerSource)).toContain('Raw border radius');
      const conditionalSource =
        "import { spacing } from '@/theme';\nexport const s = { chip: { borderRadius: true ? spacing.xs : 0 } };\n";
      expect(await lint(conditionalSource)).toContain('Raw border radius');
      const tokenSource =
        "import { layout } from '@/theme';\nexport const s = { chip: { borderRadius: layout.borderRadiusSm } };\n";
      expect(await lint(tokenSource)).not.toContain('Raw border radius');
    });

    it('refuses a radius read from a layout member that is not a radius token', async () => {
      const paddingSource =
        "import { layout } from '@/theme';\nexport const s = { card: { borderRadius: layout.cardPadding } };\n";
      expect(await lint(paddingSource)).toContain('Raw border radius');
      const tapTargetSource =
        "import { layout } from '@/theme';\nexport const s = { fab: { borderRadius: layout.minTapTarget / 2 } };\n";
      expect(await lint(tapTargetSource)).toContain('Raw border radius');
      const cornerSource =
        "import { layout } from '@/theme';\nexport const s = { sheet: { borderTopLeftRadius: layout.screenPadding } };\n";
      expect(await lint(cornerSource)).toContain('Raw border radius');
      const tokenSource =
        "import { layout } from '@/theme';\nexport const s = { fab: { borderRadius: layout.borderRadiusFull } };\n";
      expect(await lint(tokenSource)).not.toContain('Raw border radius');
    });

    it('refuses a radius computed as half a size, which is a pill', async () => {
      const halfSource =
        'const TRACK = 6;\nexport const s = { track: { height: TRACK, borderRadius: TRACK / 2 } };\n';
      expect(await lint(halfSource)).toContain('Raw border radius');
      const ringSource =
        'const size = 20;\nexport const s = { ring: { borderRadius: size / 2 + 2 } };\n';
      expect(await lint(ringSource)).toContain('Raw border radius');
      const tokenSource =
        "import { layout } from '@/theme';\nexport const s = { track: { borderRadius: layout.borderRadiusFull } };\n";
      expect(await lint(tokenSource)).not.toContain('Raw border radius');
    });

    it('requires the map text shadow token outside the theme', async () => {
      expect(await lint('export const s = { textShadowRadius: 2 };\n')).toContain(
        'Raw text shadow radius'
      );
      expect(
        await lint('export const s = { textShadowOffset: { width: 0, height: 1 } };\n')
      ).toContain('Raw text shadow offset');
      const source =
        "import { mapTextShadow } from '@/theme';\nexport const s = { ...mapTextShadow };\n";
      expect(await lint(source)).not.toContain('Raw text shadow');
    });

    it('refuses a per-corner radius and a conditional radius', async () => {
      expect(await lint('export const s = { borderTopLeftRadius: 10 };\n')).toContain(
        'Raw border radius'
      );
      expect(await lint('export const s = { borderBottomRightRadius: true ? 3 : 0 };\n')).toContain(
        'Raw border radius'
      );
    });

    it('refuses hex in TypeScript and TSX while preserving the type scale rule', async () => {
      const source = "export const s = { color: '#ff0000' };\n";
      expect(await lint(source, 'src/features/hexLintFixture.ts')).toContain('Raw hex colour');
      expect(await lint(source, 'src/features/hexLintFixture.tsx')).toContain('Raw hex colour');
      expect(
        await lint('export const s = { fontSize: 13 };\n', 'src/features/hexLintFixture.tsx')
      ).toContain('Raw font size');
      expect(
        await lint(
          'export const s = { fontSize: true ? 13 : 15 };\n',
          'src/features/hexLintFixture.tsx'
        )
      ).toContain('Raw font size');
    });

    it('refuses hex written inside a template literal, and accepts one with none', async () => {
      const file = 'src/features/hexLintFixture.ts';
      expect(await lint('export const s = { color: `#ff0000` };\n', file)).toContain(
        'Raw hex colour'
      );
      expect(await lint("export const s = `{ 'line-color': '#FFF' }`;\n", file)).toContain(
        'Raw hex colour'
      );
      expect(await lint('export const s = `line-color: ${color}`;\n', file)).not.toContain(
        'Raw hex colour'
      );
      expect(await lint('export const s = `#${id}`;\n', file)).not.toContain('Raw hex colour');
    });
  });
});

vaultDescribe('iconSize', () => {
  /**
   * Scenario: icons were drawn at seventeen sizes, so one screen's glyph read
   * larger than its neighbour's.
   *
   * Expected behaviour: the icon token holds the guide's six sizes, and the rungs
   * the text rule pairs with a type role draw larger than that role's text.
   */

  describe('the icon size token', () => {
    it('holds the six sizes of the ladder', () => {
      expect(iconSize).toEqual({ xs: 12, sm: 16, md: 20, lg: 24, xl: 32, xxl: 48 });
    });

    it('draws the text-paired rungs larger than the text they sit beside', () => {
      expect(iconSize.sm).toBeGreaterThan(typography.caption.fontSize);
      expect(iconSize.sm).toBeGreaterThan(typography.bodyCompact.fontSize);
      expect(iconSize.md).toBeGreaterThan(typography.bodySmall.fontSize);
      expect(iconSize.md).toBeGreaterThan(typography.body.fontSize);
    });
  });
});

vaultDescribe('layerScale', () => {
  /**
   * Scenario: layers were written as numbers from -1 to 1000, so the tab bar and
   * the sync pill shared 1000 and three pills shared 999, and which one covered
   * the other came down to mount order.
   *
   * Expected behaviour: the layer token holds the guide's nine rungs in
   * ascending order, and every floating piece reads a value of its own inside the
   * floating band, under the tab bar.
   */

  describe('the layer token', () => {
    it('holds the nine rungs of the scale', () => {
      expect(layers).toEqual({
        base: 0,
        raised: 1,
        sticky: 10,
        mapOverlay: 100,
        floating: 200,
        tabBar: 300,
        banner: 400,
        toast: 500,
        overlay: 600,
      });
    });

    it('orders the rungs from the base up to the overlay', () => {
      const values = Object.values(layers);
      expect(values).toEqual([...values].sort((a, b) => a - b));
      expect(new Set(values).size).toBe(values.length);
    });
  });

  describe('the floating layers', () => {
    const values = Object.values(floatingLayers);

    it('give no two floating pieces the same value', () => {
      expect(new Set(values).size).toBe(values.length);
    });

    it('keep every floating piece above the map overlays and under the tab bar', () => {
      for (const value of values) {
        expect(value).toBeGreaterThanOrEqual(layers.floating);
        expect(value).toBeLessThan(layers.tabBar);
      }
    });

    it('name the record button, the status pill stack and the return pill stack', () => {
      expect(Object.keys(floatingLayers).sort()).toEqual(
        ['recordButton', 'returnPills', 'statusPills'].sort()
      );
    });
  });
});
