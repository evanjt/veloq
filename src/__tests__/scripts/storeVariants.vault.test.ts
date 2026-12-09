/**
 * Scenario: the store listing experiments render one variable at a time from
 * the shipped captures, each against the shipped set, so a variant must change
 * its own variable and nothing else.
 *
 * Expected behaviour: the shipped variant reproduces the shipped order, layouts
 * and palette; a framing variant sets every captured shot to one layout and
 * leaves the tablet whole; the lead variant opens with its three shots and keeps
 * the rest in shipped order, each shot keeping its layout; the dark stage keeps
 * the headline readable on both of its stops.
 */

import { deviceFrame } from '../../../scripts/store-device';
import { storePalette, storePaletteFor } from '../../../scripts/store-theme';
import { CAPTURED_STEMS, SHOT_LAYOUTS } from '../../../scripts/store-shots';
import {
  SHIPPED_VARIANT,
  VARIANTS,
  variantLayout,
  variantNamed,
  variantPalette,
  variantStems,
} from '../../../scripts/store-variants';

const SLOT = { width: 1080, height: 1920, pad: 84, headH: 200 };
const LEAD = ['03-map', '01-feed', '02-section'];

/** WCAG contrast ratio of two #RRGGBB colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, b2] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b2!);
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('store variants', () => {
  it('reproduces the shipped order, layouts and palette under the shipped variant', () => {
    expect(variantStems(SHIPPED_VARIANT, CAPTURED_STEMS)).toEqual(CAPTURED_STEMS);
    for (const stem of CAPTURED_STEMS) {
      expect(variantLayout(SHIPPED_VARIANT, stem)).toBe(SHOT_LAYOUTS[stem] ?? 'whole');
    }
    expect(variantPalette(SHIPPED_VARIANT)).toBe(storePalette);
  });

  it.each(['detail', 'whole'] as const)(
    'sets every captured shot to %s under the framing-%s variant',
    (framing) => {
      const variant = variantNamed(`framing-${framing}`);
      for (const stem of CAPTURED_STEMS) expect(variantLayout(variant, stem)).toBe(framing);
    }
  );

  it('leaves the tablet whole under a detail variant, as the frame draws it', () => {
    const detail = variantLayout(variantNamed('framing-detail'), '03-map');
    expect(deviceFrame('ipad', SLOT, detail)).toEqual(deviceFrame('ipad', SLOT, 'whole'));
  });

  it('opens the lead variant with its three shots and keeps the rest in shipped order', () => {
    const order = variantStems(variantNamed('lead-map'), CAPTURED_STEMS);
    expect(order.slice(0, 3)).toEqual(LEAD);
    expect(order.slice(3)).toEqual(CAPTURED_STEMS.filter((stem) => !LEAD.includes(stem)));
  });

  it('keeps each layout with its shot when the order changes', () => {
    const variant = variantNamed('lead-map');
    for (const stem of variantStems(variant, CAPTURED_STEMS)) {
      expect(variantLayout(variant, stem)).toBe(SHOT_LAYOUTS[stem] ?? 'whole');
    }
  });

  it('names only captured shots, each once, in every variant', () => {
    for (const variant of VARIANTS) {
      const order = variantStems(variant, CAPTURED_STEMS);
      expect([...order].sort()).toEqual([...CAPTURED_STEMS].sort());
    }
  });

  it('refuses a variant name it does not hold', () => {
    expect(() => variantNamed('no-such-variant')).toThrow(/no-such-variant/);
  });

  it('gives the dark stage a headline that reads on both of its stops', () => {
    const dark = storePaletteFor('dark');
    for (const stop of [dark.stageTop, dark.stageBottom]) {
      expect(contrast(dark.cap, stop)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the shipped headline readable on the light stage', () => {
    for (const stop of [storePalette.stageTop, storePalette.stageBottom]) {
      expect(contrast(storePalette.cap, stop)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
