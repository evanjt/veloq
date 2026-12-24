import * as fs from 'fs';
import * as path from 'path';
import {
  controlHeight,
  duration,
  easingCurve,
  iconSize,
  layers,
  layout,
  MIN_TAP_TARGET,
  opacity,
  spacing,
  typography,
} from '@/theme';
import { BRAND_FAMILIES } from '@/theme/tokenFamilies';
import { brand } from '@/theme/colors';
import { colourTokens } from '@/theme/colourTokens.generated';
import { raised, shadows } from '@/theme/shadows';
import { strokeWidths } from '@/theme/strokeWidths';
import { typeface } from '@/theme/typography';
import { legacyTokenFile, type DesignTokens, type NamedValue } from '@/theme/tokenFile';

const raw = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../theme/tokens.json'), 'utf-8')
) as DesignTokens;

const file = legacyTokenFile(raw);

function value(list: NamedValue[], name: string): string {
  const token = list.find((entry) => entry.name === name);
  if (!token) throw new Error(`no token ${name}`);
  return token.value;
}

const num = (list: NamedValue[], name: string) => Number.parseFloat(value(list, name));

/**
 * Scenario: the design token file is the one source of the app's spacing, radius, control sizes,
 * icon sizes, strokes, opacity, layers, type and motion. A theme value written by hand beside its
 * token can drift from it, and then the design and the app disagree about what is on screen.
 *
 * Expected behaviour: every theme value that has a token reads exactly the token's value.
 */

describe('the theme reads the design token file', () => {
  it('takes spacing, radius and sizes from their tokens', () => {
    expect(spacing.md).toBe(num(file.spacing.tokens, 'space-md'));
    expect(spacing.smPlus).toBe(num(file.spacing.tokens, 'space-sm-plus'));
    expect(layout.screenPadding).toBe(num(file.spacing.tokens, 'screen-padding'));
    expect(layout.borderRadius).toBe(num(file.radius.tokens, 'radius'));
    expect(layout.borderRadiusXxl).toBe(num(file.radius.tokens, 'radius-xxl'));
    expect(controlHeight.button).toBe(num(file.size.tokens, 'control-button'));
    expect(MIN_TAP_TARGET.android).toBe(num(file.size.tokens, 'tap-target-android'));
    expect(layout.recordFabSize).toBe(num(file.size.tokens, 'record-fab'));
  });

  it('takes icon sizes, strokes, opacity and layers from their tokens', () => {
    expect(iconSize.lg).toBe(num(file.icon.tokens, 'icon-lg'));
    expect(strokeWidths.two).toBe(num(file.stroke.tokens, 'stroke-2'));
    expect(opacity.tint4).toBe(num(file.opacity.tokens, 'opacity-tint-4'));
    expect(layers.toast).toBe(num(file.layer.tokens, 'layer-toast'));
  });

  it('takes the type scale from its tokens', () => {
    const styles = new Map(file.type.groups.flatMap((g) => g.styles.map((s) => [s.name, s])));
    for (const [name, style] of Object.entries(typography)) {
      const token = styles.get(name);
      expect({ name, size: style.fontSize, line: style.lineHeight }).toEqual({
        name,
        size: Number.parseFloat(token?.fontSize ?? 'NaN'),
        line: Number.parseFloat(token?.lineHeight ?? 'NaN'),
      });
    }
  });

  it('draws the tab label light at rest and heavy selected, from two type tokens', () => {
    const pick = (style: (typeof typography)['tabLabel' | 'tabLabelSelected']) => ({
      family: style.fontFamily,
      size: style.fontSize,
      line: style.lineHeight,
      weight: style.fontWeight,
    });
    expect(pick(typography.tabLabel)).toEqual({
      family: typeface.family,
      size: 11,
      line: 14,
      weight: '400',
    });
    expect(pick(typography.tabLabelSelected)).toEqual({
      family: typeface.family,
      size: 11,
      line: 14,
      weight: '700',
    });
  });

  it('raises every level in each theme with the shadow and edge the token file names', () => {
    const levels = ['pill', 'card', 'mapOverlay', 'elevated', 'fab', 'modal'] as const;
    const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    const camel = (name: string) => name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    for (const theme of ['light', 'dark'] as const) {
      const set = (raw[theme] as Record<string, Record<string, { $value: string }> | undefined>)
        .raised;
      const read = (name: string) => {
        const token = set?.[name];
        if (!token) throw new Error(`no ${theme} token ${name}`);
        return token.$value;
      };
      const ref = (text: string, group: string) =>
        new RegExp(`^\\{${group}\\.(.+)\\}$`).exec(text)?.[1];
      const widthText = read('raised-edge-width');
      const strokeName = ref(widthText, 'stroke');
      const width = strokeName ? num(file.stroke.tokens, strokeName) : Number.parseFloat(widthText);
      const colourText = read('raised-edge');
      const colourName = ref(colourText, 'color');
      const colour = colourName
        ? colourTokens[theme][colourName as keyof (typeof colourTokens)[typeof theme]]
        : colourText;
      for (const level of levels) {
        const shadowName = ref(read(`raised-${kebab(level)}`), 'shadow')?.replace(/^shadow-/, '');
        const preset = shadows[camel(shadowName ?? '') as keyof typeof shadows];
        expect({ theme, level, style: raised(level, theme === 'dark') }).toEqual({
          theme,
          level,
          style: { ...preset, ...(width > 0 && { borderWidth: width, borderColor: colour }) },
        });
      }
    }
  });

  it('takes durations and easing curves from their tokens', () => {
    for (const [name, ms] of Object.entries(duration)) {
      expect({ name, ms }).toEqual({ name, ms: num(file.duration.tokens, `duration-${name}`) });
    }
    for (const [name, curve] of Object.entries(easingCurve)) {
      expect({ name, curve: `cubic-bezier(${curve.join(', ')})` }).toEqual({
        name,
        curve: value(file.easing.tokens, `easing-${name}`),
      });
    }
  });
});

/**
 * Scenario: the ground-token-text rule reads `BRAND_FAMILIES` from the source to know which brand
 * hues may colour a word, and a sweep of unused exports deleted the table, leaving the rule with
 * nothing to read.
 * Expected behaviour: the table exists and names every key of `brand`, and no more.
 */
describe('BRAND_FAMILIES', () => {
  it('classifies every brand hue and only those', () => {
    expect(Object.keys(BRAND_FAMILIES).sort()).toEqual(Object.keys(brand).sort());
  });
});
