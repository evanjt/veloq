/**
 * Scenario: the web library draws five bold type styles, a dialog width, an icon stroke and a
 * glyph fill, and the page's kit takes its variables from the page's own sheet, not from the kit's
 * whole default one.
 *
 * Expected behaviour: the token file holds each foundation under `core.web`, `core.stroke` or
 * `core.opacity`, the generated sheet carries it, the page reads each from the sheet, and every
 * `--mantine-*` property the page reads is set by the provider, the tokens or the kit-variables
 * sheet.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { Button } from '../../../web/connect/ui/Button';
import { ConnectProvider } from '../../../web/connect/ui/Provider';

const repo = join(__dirname, '../../..');
const root = join(repo, 'web/connect');
const read = (path: string) => readFileSync(join(repo, path), 'utf8');

const tokens = JSON.parse(read('src/theme/tokens.json'));
const generated = read('web/connect/tokens.generated.css');

const STRONG = {
  'micro-strong': ['11px', '14px'],
  'caption-strong': ['12px', '16px'],
  'small-strong': ['13px', '18px'],
  'body-strong': ['14px', '20px'],
  'bodyLarge-strong': ['15px', '22px'],
} as const;

describe('the web foundations in the token file', () => {
  it.each(Object.entries(STRONG))('holds %s at 600 on its base style', (name, [size, line]) => {
    const style = tokens.core.web.type[name].$value;
    expect(style).toEqual({
      fontSize: size,
      lineHeight: line,
      fontWeight: 600,
      ...style,
    });
    expect(style.fontWeight).toBe(600);
    expect(generated).toContain(`--web-type-${name}-weight: 600;`);
  });

  it('holds the dialog width, the icon stroke and the glyph fill', () => {
    expect(tokens.core.web.layout.dialog.$value).toBe('440px');
    expect(generated).toContain('--web-layout-dialog: 27.5rem;');
    expect(tokens.core.stroke['stroke-icon'].$value).toBe('1.75px');
    expect(tokens.core.opacity['opacity-glyph-fill'].$value).toBe(0.2);
    expect(generated).toMatch(/--stroke-icon: 1\.75px;/);
    expect(generated).toMatch(/--opacity-glyph-fill: 0\.2;/);
  });
});

describe('the page reads the foundations', () => {
  it('draws the dialog at the dialog width', () => {
    expect(read('web/connect/ui/Dialog.tsx') + read('web/connect/ui/layout.css')).toContain(
      '--web-layout-dialog'
    );
  });

  it('draws the sidebar group titles in the micro-strong style', () => {
    expect(read('web/connect/shell/shell.css')).toContain('--web-type-micro-strong-weight');
  });

  it('draws icons at the icon stroke and the filled glyph at the glyph fill', () => {
    expect(read('web/connect/ui/IconButton.tsx')).toContain('--stroke-icon');
    expect(read('web/connect/RailGlyph.tsx')).toContain('--opacity-glyph-fill');
  });
});

describe('the kit variables', () => {
  const provider = renderToStaticMarkup(<ConnectProvider>{null}</ConnectProvider>);
  const imported = [...read('web/connect/connect.css').matchAll(/@import\s+(?:url\()?'([^']+)'/g)]
    .map((match) => match[1])
    .filter((path) => path.endsWith('.css'));

  it('does not import the kit whole default variables', () => {
    expect(imported.some((path) => path.includes('default-css-variables'))).toBe(false);
  });

  it('sets every kit property the page reads', () => {
    const kitFiles = imported
      .filter((path) => path.startsWith('@mantine/'))
      .map((path) => readFileSync(join(repo, 'node_modules', path), 'utf8'));
    const own = imported
      .filter((path) => !path.startsWith('@mantine/'))
      .map((path) => readFileSync(join(root, path), 'utf8'));
    const ownSources = [
      ...own,
      ...['ui/Provider.tsx', 'ui/theme.ts'].map((path) => readFileSync(join(root, path), 'utf8')),
    ];
    const set = new Set(
      [provider, generated, ...own].flatMap((text) =>
        [...text.matchAll(/(--mantine-[\w-]+)\s*:/g)].map((match) => match[1])
      )
    );
    const read = new Set(
      [...kitFiles, ...ownSources].flatMap((text) =>
        [...text.matchAll(/var\((--mantine-[\w-]+)/g)].map((match) => match[1])
      )
    );
    const unset = [...read].filter(
      (name) =>
        !set.has(name) &&
        !kitFiles.some((text) => new RegExp(`${name}\\s*:`).test(text)) &&
        // Set inline on the element that reads it.
        !/^--mantine-text-wrap$/.test(name)
    );
    expect(unset).toEqual([]);
  });
});

describe('the shared components follow the web library', () => {
  const style = (element: ReactElement) =>
    /<button[^>]*style="([^"]*)"/.exec(
      renderToStaticMarkup(<ConnectProvider>{element}</ConnectProvider>)
    )?.[1] ?? '';
  const controls = read('web/connect/ui/controls.css');
  const rule = (selector: string) =>
    new RegExp(`(?:^|\\n)${selector.replace(/[[\]().*']/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(
      controls
    )?.[1] ?? '';

  it('pads a small button from space.sm-plus and a standard one from space.md', () => {
    expect(style(<Button size="sm">Go</Button>)).toContain(
      '--button-padding-x:var(--web-space-sm-plus)'
    );
    expect(style(<Button size="md">Go</Button>)).toContain(
      '--button-padding-x:var(--web-space-md)'
    );
  });

  it('sets a button label in the strong style of its size', () => {
    expect(style(<Button size="sm">Go</Button>)).toContain(
      '--button-fz:var(--web-type-caption-strong-size)'
    );
    expect(style(<Button size="md">Go</Button>)).toContain(
      '--button-fz:var(--web-type-body-strong-size)'
    );
  });

  it('edges a secondary button with the control boundary', () => {
    expect(style(<Button variant="secondary">Go</Button>)).toContain(
      'var(--colour-control-boundary)'
    );
  });

  it('draws a field as the input surface with the control boundary edge', () => {
    const field = rule('.mantine-Input-input');
    expect(field).toContain('--input-bg: var(--colour-surface-input)');
    expect(field).toContain('var(--colour-control-boundary)');
  });

  it('draws a badge in micro type with space.xxs by space.sm padding', () => {
    const badge = rule("[data-kit='badge']");
    expect(badge).toContain('padding: var(--web-space-xxs) var(--web-space-sm)');
    expect(badge).toContain('--web-type-micro-size');
  });

  it('pads a menu item xs-plus by sm-plus and draws a tooltip inverse', () => {
    expect(rule('.mantine-Menu-item')).toContain(
      'var(--web-space-xs-plus) var(--web-space-sm-plus)'
    );
    expect(rule('.mantine-Tooltip-tooltip')).toContain(
      '--tooltip-bg: var(--colour-inverse-surface)'
    );
    expect(rule('.mantine-Tooltip-tooltip')).toContain(
      '--tooltip-color: var(--colour-inverse-text)'
    );
  });

  it('draws tabs on a border line with a control-on indicator at stroke-2', () => {
    const tabs = rule("[data-kit='tabs']");
    expect(tabs).toContain('--tabs-color: var(--colour-control-on)');
    expect(tabs).toContain('--tab-border-color: var(--colour-border)');
    expect(tabs).toContain('--tabs-list-border-width: var(--stroke-2)');
    expect(rule("[data-kit='tabs'] [role='tab']")).toContain(
      'var(--web-space-sm) var(--web-space-md)'
    );
  });

  it('marks a selected row in control-on at stroke-3', () => {
    expect(read('web/connect/ui/table.css')).toContain(
      'inset var(--stroke-3) 0 0 var(--colour-control-on)'
    );
  });
});
