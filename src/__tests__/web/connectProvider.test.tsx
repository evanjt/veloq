/**
 * Scenario: the connect page's component kit is themed from the Veloq tokens, and the page's CSP
 * lets the kit inject its variables and global classes.
 *
 * Expected behaviour: the primary filled button resolves to the app's brand blue in both schemes,
 * no Mantine default colour, font or radius is left, the type scale and control heights are in rem
 * from the token file, and the fluid root font size gives the desktop scale at 1440 and a larger
 * one at 2560x1600 and with a raised browser default.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Badge, Button, DEFAULT_THEME } from '@mantine/core';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { Button as ConnectButton } from '../../../web/connect/ui/Button';
import { ConnectProvider } from '../../../web/connect/ui/Provider';
import { resolvedTheme } from '../../../web/connect/ui/theme';

const root = join(__dirname, '../../../web/connect');
const tokensCss = readFileSync(join(root, 'tokens.generated.css'), 'utf8');
// The kit's own stylesheet holds the variables the theme leaves at their defaults, such as the
// filled variant, which reads the theme's primary shade.
const kitCss = readFileSync(
  join(__dirname, '../../../node_modules/@mantine/core/styles.css'),
  'utf8'
);

type Scheme = 'light' | 'dark';

/** Every `selector { name: value }` rule of a stylesheet, in order. */
function rules(css: string): { selector: string; declarations: Map<string, string> }[] {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map(
    (match) => ({
      selector: match[1].trim(),
      declarations: new Map(
        [...match[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);?/g)].map((d) => [d[1], d[2].trim()])
      ),
    })
  );
}

/** The value of a custom property for a scheme, as the sheet last declares it. */
function lookup(sheet: ReturnType<typeof rules>, scheme: Scheme, property: string) {
  const applies = (selector: string) =>
    selector.split(',').some((part) => {
      const text = part.trim();
      if (text === ':root' || text === ':host') return true;
      const attribute = /data-mantine-color-scheme=["'](light|dark)["']/.exec(text);
      if (attribute) return attribute[1] === scheme;
      return text === ':root[data-theme="dark"]' && scheme === 'dark';
    });
  let found: string | undefined;
  for (const rule of sheet)
    if (applies(rule.selector) && rule.declarations.has(property))
      found = rule.declarations.get(property);
  return found;
}

/** A value for a scheme, following `var()` reads to a literal. */
function literal(sheet: ReturnType<typeof rules>, scheme: Scheme, value: string | undefined) {
  let current = value;
  for (let depth = 0; current !== undefined && depth < 12; depth += 1) {
    const read = /^var\((--[\w-]+)\)$/.exec(current);
    if (!read) break;
    current = lookup(sheet, scheme, read[1]);
  }
  return current ?? '';
}

function resolve(sheet: ReturnType<typeof rules>, scheme: Scheme, name: string): string {
  return literal(sheet, scheme, lookup(sheet, scheme, name));
}

const injected = () => {
  const markup = renderToStaticMarkup(<ConnectProvider>{null}</ConnectProvider>);
  return (
    markup
      .match(/<style[^>]*>([\s\S]*?)<\/style>/g)
      ?.map((tag) => tag.replace(/<\/?style[^>]*>/g, ''))
      .join('\n') ?? ''
  );
};

// The page's own variables for the kit, which set the disabled and placeholder roles per scheme
// after the kit's defaults, as `connect.css` imports them.
const kitVariablesCss = readFileSync(join(root, 'ui/kitVariables.css'), 'utf8');

const sheet = rules(`${tokensCss}\n${kitCss}\n${kitVariablesCss}\n${injected()}`);

/** The custom properties a rendered button or badge sets inline, as a map from name to value. */
function inlineVars(element: ReactElement): Map<string, string> {
  const markup = renderToStaticMarkup(<ConnectProvider>{element}</ConnectProvider>);
  const style =
    /<(?:button|div)[^>]*style="([^"]*--(?:button|badge)-[^"]*)"/.exec(markup)?.[1] ?? '';
  return new Map([...style.matchAll(/(--[\w-]+):([^;]+)/g)].map((m) => [m[1], m[2].trim()]));
}

/** WCAG contrast ratio between two six-digit hex colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    expect(hex).toMatch(/^#[0-9A-Fa-f]{6}$/);
    const [r, g, b] = [1, 3, 5].map((at) => {
      const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
      return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

describe('the colour roles of the kit', () => {
  it.each<Scheme>(['light', 'dark'])(
    'keeps a default button label legible on its background in %s',
    (scheme) => {
      const vars = inlineVars(<Button variant="default">Go</Button>);
      const label = literal(sheet, scheme, vars.get('--button-color'));
      const background = literal(sheet, scheme, vars.get('--button-bg'));
      expect(contrast(label, background)).toBeGreaterThanOrEqual(4.5);
    }
  );

  it.each<Scheme>(['light', 'dark'])(
    'keeps a destructive button label legible on the page surface in %s',
    (scheme) => {
      const vars = inlineVars(<ConnectButton variant="destructive">Remove</ConnectButton>);
      const label = literal(sheet, scheme, vars.get('--button-color'));
      const surface = resolve(sheet, scheme, '--colour-surface');
      expect(contrast(label, surface)).toBeGreaterThanOrEqual(4.5);
    }
  );

  it.each<[string, Scheme]>(
    ['warning', 'success', 'danger', 'orange', 'lime', 'green', 'pink', 'red'].flatMap((color) => [
      [color, 'light'] as [string, Scheme],
      [color, 'dark'] as [string, Scheme],
    ])
  )('keeps a light %s badge label legible on its background in %s', (color, scheme) => {
    const vars = inlineVars(
      <Badge variant="light" color={color}>
        Experimental
      </Badge>
    );
    const label = literal(sheet, scheme, vars.get('--badge-color'));
    const background = literal(sheet, scheme, vars.get('--badge-bg'));
    expect(contrast(label, background)).toBeGreaterThanOrEqual(4.5);
  });

  it.each<Scheme>(['light', 'dark'])(
    'draws a filled button label in white on the brand blue in %s',
    (scheme) => {
      const vars = inlineVars(<Button variant="filled">Go</Button>);
      const label = literal(sheet, scheme, vars.get('--button-color'));
      const background = literal(sheet, scheme, vars.get('--button-bg'));
      expect(label).toBe('#FFFFFF');
      expect(contrast(label, background)).toBeGreaterThanOrEqual(4.5);
    }
  );

  it.each<Scheme>(['light', 'dark'])(
    'keeps a disabled field legible on the page background in %s',
    (scheme) => {
      const page = resolve(sheet, scheme, '--colour-surface-page');
      const disabled = resolve(sheet, scheme, '--mantine-color-disabled-color');
      expect(contrast(disabled, page)).toBeGreaterThanOrEqual(3);
    }
  );

  it.each<Scheme>(['light', 'dark'])(
    'maps Mantine white and black to the fixed white and near-black tokens in %s',
    (scheme) => {
      expect(resolve(sheet, scheme, '--mantine-color-white')).toBe('#FFFFFF');
      expect(resolve(sheet, scheme, '--mantine-color-black')).toBe('#0F1217');
    }
  );

  it.each<Scheme>(['light', 'dark'])(
    'sets the body to the surface role and the text to the text role in %s',
    (scheme) => {
      expect(resolve(sheet, scheme, '--mantine-color-body')).toBe(
        resolve(sheet, scheme, '--colour-surface')
      );
      expect(resolve(sheet, scheme, '--mantine-color-text')).toBe(
        resolve(sheet, scheme, '--colour-text-primary')
      );
    }
  );
});

describe('the connect provider', () => {
  it.each<[Scheme, string]>([
    ['light', '#2F6699'],
    ['dark', '#3D74A8'],
  ])('draws the primary filled button in the app brand blue in %s', (scheme, blue) => {
    const filled = resolve(sheet, scheme, '--mantine-color-blue-filled');
    expect(filled.toUpperCase()).toBe(blue);
  });

  vaultIt('injects the kit variables and does not leave a Mantine default colour', () => {
    const css = injected();
    expect(css).toContain('--mantine-color-blue-6');
    const theme = resolvedTheme();
    for (const name of Object.keys(DEFAULT_THEME.colors)) {
      const ours = theme.colors[name];
      expect(ours.every((shade) => /^var\(--colour-/.test(shade))).toBe(true);
    }
    expect(theme.fontFamily).toBe('var(--font-sans)');
    expect(theme.fontFamilyMonospace).toBe('var(--font-mono)');
    expect(theme.radius).not.toEqual(DEFAULT_THEME.radius);
    expect(theme.defaultRadius).toBe('md');
  });

  vaultIt('writes the desktop type scale and control heights in rem', () => {
    const theme = resolvedTheme();
    expect(theme.fontSizes.md).toBe('0.875rem');
    expect(theme.fontSizes.xl).toBe('1.0625rem');
    expect(theme.radius.md).toBe('0.375rem');
    const css = injected();
    expect(css).not.toMatch(/--mantine-font-size-md:[^;]*px/);
  });

  vaultIt('sets a button to the 30 px control height and a compact one to 24 px', () => {
    const vars = resolvedTheme().components.Button.vars;
    const rootVars = (size: string) =>
      (vars(resolvedTheme(), { size }, undefined as never) as { root: Record<string, string> })
        .root['--button-height'];
    expect(rootVars('md')).toBe('1.875rem');
    expect(rootVars('xs')).toBe('1.5rem');
  });
});

describe('the page root font size', () => {
  const css = readFileSync(join(root, 'connect.css'), 'utf8');
  const declaration = /html\s*\{[^}]*font-size:\s*([^;]+);/.exec(css)?.[1].trim() ?? '';
  const clampTerms = /clamp\(([^()]+)\)/.exec(declaration)?.[1].split(',') ?? [];

  vaultIt('is a clamp of percent, viewport width and rem terms', () => {
    expect(clampTerms).toHaveLength(3);
    const [min, preferred, max] = clampTerms.map((term) => term.trim());
    expect(min).toMatch(/^[\d.]+%$/);
    expect(max).toMatch(/^[\d.]+%$/);
    expect(preferred.split('+').map((term) => term.trim())).toEqual([
      expect.stringMatching(/^[\d.]+vw$/),
      expect.stringMatching(/^[\d.]+rem$/),
    ]);
  });

  vaultIt('holds no pixel length, so the browser default and zoom both count', () => {
    expect(declaration).not.toMatch(/px/);
  });

  vaultIt('is scaled by the text size multiplier, which is 1 until a choice sets it', () => {
    expect(declaration).toMatch(/\*\s*var\(--text-scale,\s*1\)/);
  });

  vaultIt('gives the smaller choice a multiplier under 1 and the larger one over 1', () => {
    const multiplier = (choice: string) =>
      Number(
        new RegExp(
          `html\\[data-text-size=['"]${choice}['"]\\]\\s*\\{[^}]*--text-scale:\\s*([\\d.]+)`
        ).exec(css)?.[1]
      );
    expect(multiplier('smaller')).toBeLessThan(1);
    expect(multiplier('smaller')).toBeGreaterThan(0);
    expect(multiplier('larger')).toBeGreaterThan(1);
  });
});

describe('the web scale tokens', () => {
  vaultIt('writes every length in rem', () => {
    const lengths = tokensCss
      .split('\n')
      .filter((line) => /^\s*--web-(type-[a-zA-Z]+-(size|line)|size|radius|layout)-/.test(line));
    expect(lengths.length).toBeGreaterThan(0);
    for (const line of lengths) expect(line).not.toMatch(/px/);
    expect(tokensCss).toContain('--web-type-body-size: 0.875rem;');
    expect(tokensCss).toContain('--web-size-control: 1.875rem;');
  });
});
