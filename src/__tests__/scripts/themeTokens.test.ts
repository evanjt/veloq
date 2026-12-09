/**
 * Scenario: the app's theme files read their numbers from a table generated out of the design
 * token file, so the table must carry every family as plain numbers React Native takes.
 *
 * Expected behaviour: lengths and durations lose their units, curves keep their four points, type
 * styles carry size, line height, weight and any letter spacing, and a value that is not a number
 * is refused rather than written as NaN.
 */

import { renderThemeTokens, tokenNumber } from '@/../scripts/lib/tokenOutputs';
import type { FlatTokenFile, NamedValue } from '@/theme/tokenFile';

const list = (...rows: [string, string][]): { tokens: NamedValue[] } => ({
  tokens: rows.map(([name, value]) => ({ name, value })),
});

const FILE: FlatTokenFile = {
  color: { themes: [{ id: 'light' }, { id: 'dark' }], tokens: [] },
  type: {
    fonts: [],
    families: { sans: 'Example Sans' },
    groups: [
      {
        name: 'Body',
        family: 'sans',
        styles: [
          { name: 'body', fontSize: '16px', lineHeight: '22px', fontWeight: 400 },
          {
            name: 'label',
            fontSize: '11px',
            lineHeight: '14px',
            fontWeight: 600,
            letterSpacing: '0.4px',
          },
        ],
      },
    ],
  },
  spacing: list(['space-md', '16px']),
  radius: list(['radius', '16px'], ['radius-full', '9999px']),
  size: list(['control-button', '40px']),
  shadow: list(),
  opacity: list(['opacity-tint-4', '0.3']),
  icon: list(['icon-lg', '24px']),
  stroke: list(['stroke-hairline', '0.5px']),
  layer: list(['layer-toast', '500']),
  duration: list(['duration-standard', '250ms']),
  easing: {
    tokens: [
      { name: 'easing-standard', value: 'cubic-bezier(0.4, 0, 0.2, 1)', curve: [0.4, 0, 0.2, 1] },
    ],
  },
  focus: list(),
  themed: { tokens: [] },
  web: { type: [], size: [], radius: [], space: [], layout: [], breakpoint: [] },
};

describe('the theme token table', () => {
  const text = renderThemeTokens(FILE);

  it('writes lengths, counts and durations as numbers', () => {
    expect(text).toContain("'space-md': 16,");
    expect(text).toContain('radius: 16,');
    expect(text).toContain("'radius-full': 9999,");
    expect(text).toContain("'opacity-tint-4': 0.3,");
    expect(text).toContain("'stroke-hairline': 0.5,");
    expect(text).toContain("'layer-toast': 500,");
    expect(text).toContain("'duration-standard': 250,");
  });

  it('keeps a curve as its four control points', () => {
    expect(text).toContain("'easing-standard': [0.4, 0, 0.2, 1],");
  });

  it('writes each type style with its weight name and only the spacing it has', () => {
    expect(text).toContain("body: { fontSize: 16, lineHeight: 22, fontWeight: '400' },");
    expect(text).toContain(
      "label: { fontSize: 11, lineHeight: 14, fontWeight: '600', letterSpacing: 0.4 },"
    );
  });

  it('writes a themed value per theme with its alias resolved', () => {
    const themed = (name: string, type: string, light: string, dark: string) => ({
      name,
      type,
      value: { light, dark },
    });
    const table = renderThemeTokens({
      ...FILE,
      color: {
        themes: [{ id: 'light' }, { id: 'dark' }],
        tokens: [{ name: 'edge', value: { light: '#eeeeee', dark: '#646d7a' } }],
      },
      stroke: list(['stroke-1', '1px']),
      shadow: list(['shadow-card', '0 1px 2px #000'], ['shadow-none', '0 0 0 #0000']),
      themed: {
        tokens: [
          themed('raised-edge', 'color', 'rgba(0, 0, 0, 0)', '{color.edge}'),
          themed('raised-edge-width', 'dimension', '0px', '{stroke.stroke-1}'),
          themed('raised-card', 'shadow', '{shadow.shadow-card}', '{shadow.shadow-none}'),
        ],
      },
    });
    const sets = table.slice(table.indexOf('themedTokens'));
    expect(sets.slice(0, sets.indexOf('dark:'))).toContain(
      "'raised-edge': 'rgba(0, 0, 0, 0)',\n    'raised-edge-width': 0,\n    'raised-card': 'shadow-card',"
    );
    expect(sets.slice(sets.indexOf('dark:'))).toContain(
      "'raised-edge': '#646D7A',\n    'raised-edge-width': 1,\n    'raised-card': 'shadow-none',"
    );
  });

  it('refuses a themed value that names no token', () => {
    expect(() =>
      renderThemeTokens({
        ...FILE,
        themed: {
          tokens: [
            {
              name: 'raised-card',
              type: 'shadow',
              value: { light: '{shadow.shadow-gone}', dark: '{shadow.shadow-gone}' },
            },
          ],
        },
      })
    ).toThrow('raised-card');
  });

  it('refuses a value that is not a number', () => {
    expect(() => tokenNumber({ name: 'space-odd', value: 'auto' })).toThrow('space-odd');
    expect(() =>
      renderThemeTokens({ ...FILE, spacing: list(['space-odd', 'calc(1px + 2px)']) })
    ).toThrow('space-odd');
  });
});
