/**
 * Scenario: an athlete scrolls the feed. The list keeps two to three screens of
 * cards mounted either side of the viewport so scrolling does not blank, and
 * every mounted card used to ask for a map render on mount.
 *
 * Expected behaviour: mounting and asking are two different questions. A render
 * costs a WebView pass and a bridge crossing, so a card asks only once it is on
 * screen or one screen from it.
 */

import {
  withinPreviewRange,
  setVisibleRange,
  onPreviewRangeChange,
} from '@/features/activity/lib/previewRange';

describe('which mounted cards may ask for a render', () => {
  it('stops at the end of that screen', () => {
    expect(withinPreviewRange(9, { first: 3, last: 5 })).toBe(false);
    expect(withinPreviewRange(20, { first: 3, last: 5 })).toBe(false);
  });
});

describe('the range the feed publishes', () => {
  beforeEach(() => {
    setVisibleRange(null);
  });

  it('stops telling a listener that has unsubscribed', () => {
    const heard: number[] = [];
    const stop = onPreviewRangeChange(() => heard.push(1));

    stop();
    setVisibleRange({ first: 5, last: 7 });

    expect(heard).toHaveLength(0);
  });
});
