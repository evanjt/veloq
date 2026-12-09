/**
 * Scenario: Connect pane and column widths are kept as pixels at the default 16 px root and drawn
 * as rem, so they follow the reader's text size.
 *
 * Expected behaviour: a kept width is drawn at its rem value, a measured or dragged pixel width is
 * converted back to the kept unit at the live root size, and a missing root reads as the default.
 */

import {
  DEFAULT_ROOT_PX,
  fromScreenPx,
  remLength,
  rootFontPx,
  toScreenPx,
} from '../../../web/connect/ui/rootSize';

type Globals = { document?: unknown; getComputedStyle?: unknown };
const globals = globalThis as unknown as Globals;

afterEach(() => {
  delete globals.document;
  delete globals.getComputedStyle;
});

describe('the root size', () => {
  it('draws a kept width as rem and reads a screen pixel back at the live root', () => {
    expect(remLength(320)).toBe('20rem');
    expect(remLength(48)).toBe('3rem');
    expect(fromScreenPx(400, 20)).toBe(320);
    expect(fromScreenPx(320, 16)).toBe(320);
    expect(toScreenPx(320, 20)).toBe(400);
  });

  it('falls back to the default root where there is no document, or a size that is not a length', () => {
    expect(rootFontPx()).toBe(DEFAULT_ROOT_PX);
    expect(fromScreenPx(100, 0)).toBe(100);
    expect(fromScreenPx(100, Number.NaN)).toBe(100);
  });

  it('reads the root font size the style read reports, and the default where it gives none', () => {
    globals.document = { documentElement: {} };
    expect(rootFontPx()).toBe(DEFAULT_ROOT_PX);
    globals.getComputedStyle = () => ({ fontSize: '20px' });
    expect(rootFontPx()).toBe(20);
    globals.getComputedStyle = () => ({ fontSize: '' });
    expect(rootFontPx()).toBe(DEFAULT_ROOT_PX);
  });
});
