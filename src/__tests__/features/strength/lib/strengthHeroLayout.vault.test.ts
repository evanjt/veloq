import { strengthHeroLayout } from '@/features/strength/lib/strengthHeroLayout';

const WINDOW_HEIGHT = 851;
const TAB_STRIP_HEIGHT = 48;

describe('strengthHeroLayout', () => {
  const layout = strengthHeroLayout({ windowHeight: WINDOW_HEIGHT, headerBottom: 70, scale: 0.5 });

  it('rests at no more than 250 dp', () => {
    expect(layout.restHeight).toBeGreaterThan(0);
    expect(layout.restHeight).toBeLessThanOrEqual(250);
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
