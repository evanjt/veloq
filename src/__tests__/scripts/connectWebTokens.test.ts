/**
 * Scenario: the connect page reads a desktop scale from the token file, not the phone's type roles.
 *
 * Expected behaviour: `renderCss` emits each `web` entry as a `--web-*` custom property.
 */

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { renderCss, type TokenFile } from '../../../scripts/lib/colourTokens';
import { OUT_CSS, renderOutputs } from '../../../scripts/lib/tokenOutputs';
import { legacyTokenFile } from '../../theme/tokenFile';

const ROOT = resolve(__dirname, '../../..');

const file = {
  color: { themes: [{ id: 'light' }], tokens: [{ name: 'ink', value: { light: '#111111' } }] },
  web: {
    type: [{ name: 'body', fontSize: '14px', lineHeight: '20px', fontWeight: 400 }],
    size: [{ name: 'row', value: '32px' }],
    radius: [{ name: 'md', value: '6px' }],
    space: [{ name: 'md', value: '16px' }],
    layout: [{ name: 'sidebar', value: '232px' }],
    breakpoint: [{ name: 'md', value: '900px' }],
    numerals: 'tabular-nums',
  },
} as unknown as TokenFile;

it('emits the desktop scale as --web-* custom properties, each pixel length in rem', () => {
  const css = renderCss(file, { light: { ink: '#111111' }, dark: {} }, { light: {}, dark: {} }, []);

  expect(css).toContain('--web-type-body-size: 0.875rem;');
  expect(css).toContain('--web-type-body-line: 1.25rem;');
  expect(css).toContain('--web-type-body-weight: 400;');
  expect(css).toContain('--web-size-row: 2rem;');
  expect(css).toContain('--web-radius-md: 0.375rem;');
  expect(css).toContain('--web-space-md: 1rem;');
  expect(css).toContain('--web-layout-sidebar: 14.5rem;');
  expect(css).toContain('--web-breakpoint-md: 56.25rem;');
  expect(css).toContain('--web-numerals: tabular-nums;');
});

it('passes a length that is not in pixels through unchanged', () => {
  const pill = {
    ...file,
    web: { ...file.web, radius: [{ name: 'full', value: '9999rem' }] },
  } as unknown as TokenFile;
  const css = renderCss(pill, { light: { ink: '#111111' }, dark: {} }, { light: {}, dark: {} }, []);

  expect(css).toContain('--web-radius-full: 9999rem;');
});

describe('the web type scale and the faces the page loads', () => {
  const readJson = (rel: string) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
  const css = renderOutputs(
    legacyTokenFile(readJson('src/theme/tokens.json')),
    readJson('src/theme/colourRoles.json')
  )[OUT_CSS];

  it('loads a face at every weight the web type scale names', () => {
    const loaded = [...css.matchAll(/@font-face \{[^}]*font-weight: (\d+);/g)].map((m) =>
      Number(m[1])
    );
    const named = [...css.matchAll(/--web-type-[A-Za-z]+-weight: (\d+);/g)].map((m) =>
      Number(m[1])
    );

    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((weight) => !loaded.includes(weight))).toEqual([]);
  });

  it('names each face as the WOFF2 file the build writes from the TrueType source', () => {
    const faces = [...css.matchAll(/src: url\('([^']+)'\) format\('([^']+)'\);/g)];

    expect(faces).toHaveLength(3);
    for (const [, url, format] of faces) {
      expect(url.endsWith('.woff2')).toBe(true);
      expect(format).toBe('woff2');
    }
  });
});
