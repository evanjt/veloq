import {
  TOUR_PICTURE_GAP,
  TOUR_SLIDE_PADDING_TOP,
  tourSlideLayout,
} from '@/features/settings/lib/tour/tourSlideFit';

describe('tourSlideLayout', () => {
  it('keeps the title and body on screen when the picture is taller than the slide at its floor', () => {
    const slide = 600;
    const header = 200;
    const picture = 1563;
    const layout = tourSlideLayout(slide, header, picture);
    expect(layout.textHeight ?? header).toBeGreaterThan(0);
    const used =
      TOUR_SLIDE_PADDING_TOP +
      (layout.textHeight ?? header) +
      TOUR_PICTURE_GAP +
      (layout.pictureFrameHeight ?? picture * layout.pictureScale);
    expect(used).toBeLessThanOrEqual(slide);
    expect(layout.pictureScrolls).toBe(true);
    expect(layout.pictureScale).toBe(1);
  });

  it('leaves a picture that fits alone', () => {
    const layout = tourSlideLayout(900, 200, 300);
    expect(layout.pictureScrolls).toBe(false);
    expect(layout.scrolls).toBe(false);
    expect(layout.pictureScale).toBe(1);
  });
});

describe('tourSlideLayout with a tall header', () => {
  it('scrolls the text at a height above zero and never lets the picture push it out', () => {
    const layout = tourSlideLayout(600, 500, 1563);
    expect(layout.scrolls).toBe(true);
    expect(layout.textHeight).toBeGreaterThan(0);
    expect(layout.pictureFrameHeight).toBeGreaterThan(0);
    const used =
      TOUR_SLIDE_PADDING_TOP +
      (layout.textHeight as number) +
      TOUR_PICTURE_GAP +
      (layout.pictureFrameHeight as number);
    expect(used).toBeLessThanOrEqual(600);
  });
});
