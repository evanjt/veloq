/**
 * Scenario: a page scroll view sits on a tab pager page beside the one on show.
 * Expected behaviour: it scrolls nested only while its page is on show, and outside a pager.
 */
import React from 'react';
import { render } from '@testing-library/react-native';

import { PageScrollView } from '@/shared/ui/PageScrollView';
import { PagerPageContext } from '@/shared/ui/pagerPageScroll';

const nested = (onShow: boolean | null) => {
  const { getByTestId } = render(
    <PagerPageContext.Provider value={onShow}>
      <PageScrollView testID="page" />
    </PagerPageContext.Provider>
  );
  return getByTestId('page').props.nestedScrollEnabled;
};

describe('PageScrollView', () => {
  it('scrolls nested on the page on show', () => expect(nested(true)).toBe(true));
  it('does not scroll nested on a page beside it', () => expect(nested(false)).toBe(false));
  it('scrolls nested outside a pager', () => expect(nested(null)).toBe(true));
});
