import {
  STRENGTH_HERO_KEY_ROW,
  STRENGTH_HERO_TITLE_ROW,
  strengthHeroLayout,
} from '@/features/strength/lib/strengthHeroLayout';
import { BODY_INTRINSIC_H } from '@/features/strength/lib/bodyScale';

const WINDOW_HEIGHT = 851;
const TAB_STRIP_HEIGHT = 48;
const REST_CEILING = 278;

describe('strengthHeroLayout', () => {
  const layout = strengthHeroLayout({ windowHeight: WINDOW_HEIGHT, headerBottom: 70, scale: 0.5 });

  it('rests at no more than 278 dp, the figures with the role key row and the title row', () => {
    expect(layout.restHeight).toBeGreaterThan(0);
    expect(layout.restHeight).toBeLessThanOrEqual(REST_CEILING);
  });

  it('counts the figures, the role key row and the title row in its rest height', () => {
    expect(layout.restHeight).toBe(
      layout.topPadding + BODY_INTRINSIC_H * 0.5 + STRENGTH_HERO_KEY_ROW + STRENGTH_HERO_TITLE_ROW
    );
  });

  it('leaves the first exercise heading on screen at rest', () => {
    expect(layout.restHeight + TAB_STRIP_HEIGHT).toBeLessThan(WINDOW_HEIGHT - TAB_STRIP_HEIGHT);
  });

  it('gives the hero a collapse range', () => {
    expect(layout.collapseRange).toBeGreaterThan(0);
  });

  it('grows with the figures', () => {
    const larger = strengthHeroLayout({
      windowHeight: WINDOW_HEIGHT,
      headerBottom: 70,
      scale: 0.65,
    });
    expect(larger.restHeight).toBeGreaterThan(layout.restHeight);
  });

  it('draws the header over the figures instead of padding below it', () => {
    expect(layout.topPadding).toBeLessThan(70);
    expect(layout.topPadding).toBeGreaterThanOrEqual(0);
  });
});
