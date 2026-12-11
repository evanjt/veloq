/**
 * @jest-environment jsdom
 *
 * Scenario: a chart is saved as a PNG with the colour behind it written on a backing rectangle. A
 * figure with no background of its own, on a transparent page, takes the page's neutral token.
 *
 * Expected behaviour: a transparent figure on a transparent page is backed by the value the
 * neutral token resolves to; a figure with its own background is backed by that background; with
 * no token to read, no backing rectangle is written rather than one with an empty fill.
 */

import { svgAsDrawn } from '../../../web/connect/charts/chartImage';

const TRANSPARENT = 'rgba(0, 0, 0, 0)';

function chart(figureBackground: string): SVGSVGElement {
  document.body.innerHTML =
    '<figure><svg width="10" height="10"><path d="M0 0L10 10" stroke="black"/></svg></figure>';
  (document.querySelector('figure') as HTMLElement).style.backgroundColor = figureBackground;
  return document.querySelector('svg') as SVGSVGElement;
}

const backing = (svg: string) => new RegExp(`<rect[^>]*width="100%"[^>]*fill="([^"]*)"`).exec(svg);

beforeEach(() => {
  document.body.style.backgroundColor = TRANSPARENT;
  document.documentElement.style.setProperty('--colour-neutral-0', '#ABCDEF');
});

afterEach(() => {
  document.body.removeAttribute('style');
  document.documentElement.removeAttribute('style');
});

vaultIt('backs a transparent figure on a transparent page with the neutral token', () => {
  const drawn = svgAsDrawn(chart(TRANSPARENT));

  expect(backing(drawn)?.[1]).toBe('#ABCDEF');
});

vaultIt('backs a figure with its own background with that background', () => {
  const drawn = svgAsDrawn(chart('rgb(1, 2, 3)'));

  expect(backing(drawn)?.[1]).toBe('rgb(1, 2, 3)');
});

vaultIt('writes no backing rectangle when the neutral token is not loaded', () => {
  document.documentElement.style.removeProperty('--colour-neutral-0');

  const drawn = svgAsDrawn(chart(TRANSPARENT));

  expect(backing(drawn)).toBeNull();
});
