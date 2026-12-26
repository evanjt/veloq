import { layout, spacing } from '@/theme';

/** The space the tour card leaves either side of it in the window. */
const TOUR_CARD_MARGIN = spacing.xl;

/**
 * The tour card's width, which every slide in it shares: the window less its margin on a phone,
 * and the readable column's width in a wider window, where the card is centred.
 */
export function tourCardWidth(windowWidth: number): number {
  return Math.min(windowWidth - TOUR_CARD_MARGIN * 2, layout.maxContentWidth);
}

/** The tour card's tallest extent, as a share of the window height. */
export const TOUR_CARD_HEIGHT_RATIO = 0.8;

/** Space above a slide's icon. */
export const TOUR_SLIDE_PADDING_TOP = spacing.lg;

/** Space between a slide's body text and its picture. */
export const TOUR_PICTURE_GAP = spacing.sm + spacing.md;

/**
 * The height the slides may take: what the card holds at its tallest, less the
 * dots and buttons drawn under them.
 */
export function tourSlideAreaHeight(windowHeight: number, chromeHeight: number): number {
  return Math.max(0, windowHeight * TOUR_CARD_HEIGHT_RATIO - chromeHeight);
}

/** The height a slide's picture may take under its icon, title and body. */
function tourPictureSpace(slideHeight: number, headerHeight: number): number {
  return Math.max(0, slideHeight - TOUR_SLIDE_PADDING_TOP - headerHeight - TOUR_PICTURE_GAP);
}

/**
 * The scale that fits a picture into its space: never larger than its own
 * size, and shrunk to exactly the space when it is taller.
 */
function tourPictureScale(naturalHeight: number, space: number): number {
  if (naturalHeight <= 0) return 1;
  return Math.min(1, Math.max(0, space / naturalHeight));
}

/**
 * The least share of its own height a picture is drawn at. Below it the
 * picture would be a sliver, so it holds here and the title and body scroll.
 */
const TOUR_PICTURE_FLOOR = 0.5;

/** The share of the slide the title and body keep once they scroll. */
const TOUR_TEXT_MIN_SHARE = 0.35;

interface TourSlideLayout {
  pictureScale: number;
  scrolls: boolean;
  /** The height the scrolling title and body may take; undefined when they do not scroll. */
  textHeight: number | undefined;
  /** True when the picture is cut to the space left and scrolls at its own size. */
  pictureScrolls: boolean;
  /** The height of the scrolling picture's frame; undefined when it does not scroll. */
  pictureFrameHeight: number | undefined;
}

/**
 * How a slide fits its area: the picture shrinks to the space under the title
 * and body down to its floor, and once even that does not fit, the title and
 * body scroll above it. The text never drops below a share of the slide: a
 * picture still too tall then scrolls at full size in the space left. A header
 * not yet laid out changes nothing, so the first frame neither shrinks nor scrolls.
 */
export function tourSlideLayout(
  slideHeight: number,
  headerHeight: number,
  pictureHeight: number
): TourSlideLayout {
  const whole = {
    pictureScale: 1,
    scrolls: false,
    textHeight: undefined,
    pictureScrolls: false,
    pictureFrameHeight: undefined,
  };
  if (headerHeight <= 0) return whole;
  const fit = tourPictureScale(pictureHeight, tourPictureSpace(slideHeight, headerHeight));
  const pictureScale = pictureHeight > 0 ? Math.max(TOUR_PICTURE_FLOOR, fit) : 1;
  const pictureDrawn = pictureHeight * pictureScale;
  const needed = TOUR_SLIDE_PADDING_TOP + headerHeight + TOUR_PICTURE_GAP + pictureDrawn;
  if (needed <= slideHeight) return { ...whole, pictureScale };
  const room = slideHeight - TOUR_SLIDE_PADDING_TOP - TOUR_PICTURE_GAP;
  const minText = Math.min(headerHeight, slideHeight * TOUR_TEXT_MIN_SHARE);
  const textHeight = Math.max(minText, room - pictureDrawn);
  if (pictureDrawn <= room - textHeight) {
    return { ...whole, pictureScale, scrolls: true, textHeight };
  }
  const textScrolls = textHeight < headerHeight;
  return {
    pictureScale: 1,
    scrolls: textScrolls,
    textHeight: textScrolls ? textHeight : undefined,
    pictureScrolls: true,
    pictureFrameHeight: Math.max(0, room - textHeight),
  };
}

/** The least space between two of the tour's footer buttons. */
export const TOUR_FOOTER_GAP = spacing.sm;

/** The natural widths of the tour's footer buttons; zero for one the slide does not show. */
interface TourFooterWidths {
  skip: number;
  showMe: number;
  next: number;
}

/**
 * Whether the footer's buttons sit in one row or stack, Show Me over Skip and
 * Next: one row when their natural widths and the gaps between them fit the
 * row. A row not yet laid out keeps one row, so the first frame does not stack.
 */
export function tourFooterLayout(rowWidth: number, widths: TourFooterWidths): 'row' | 'stacked' {
  if (rowWidth <= 0) return 'row';
  const shown = [widths.skip, widths.showMe, widths.next].filter((width) => width > 0);
  const needed =
    shown.reduce((sum, width) => sum + width, 0) + Math.max(0, shown.length - 1) * TOUR_FOOTER_GAP;
  return needed <= rowWidth ? 'row' : 'stacked';
}
