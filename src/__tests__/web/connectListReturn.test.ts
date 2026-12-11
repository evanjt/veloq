/**
 * Scenario: the athlete opens a row on a list, then goes back or follows the breadcrumb.
 *
 * Expected behaviour: the list comes back as it was left. The crumb above a detail page is the
 * last address the list showed, filter and sort included. A feed asks for as many pages as the
 * remembered row needs. A selection of one item is written to the address like a selection of
 * several.
 */

import { writeSelection, readIds } from '../../../web/connect/compare';
import { pagesHolding } from '../../../web/connect/feedReads';
import { FEED_PAGE_SIZE } from '../../../web/connect/link';
import { forgetLists, rememberList } from '../../../web/connect/listMemory';
import { pageFor } from '../../../web/connect/pages';
import { parse } from '../../../web/connect/router';

describe('pagesHolding', () => {
  it('needs one page for the first page and for no place at all', () => {
    expect(pagesHolding(null)).toBe(1);
    expect(pagesHolding(0)).toBe(1);
    expect(pagesHolding(FEED_PAGE_SIZE - 1)).toBe(1);
  });

  it('needs the page the row sits on and every page before it', () => {
    expect(pagesHolding(FEED_PAGE_SIZE)).toBe(2);
    expect(pagesHolding(150)).toBe(Math.ceil(151 / FEED_PAGE_SIZE));
    expect(pagesHolding(3 * FEED_PAGE_SIZE - 1)).toBe(3);
  });
});

describe('the crumb above a detail page', () => {
  beforeEach(forgetLists);

  const crumb = (hash: string) => pageFor(parse(hash)).parents[0]?.href;

  vaultIt('is the bare list before any list address was shown', () => {
    expect(crumb('#/activity/a1')).toBe('#/activities');
    expect(crumb('#/route/r1')).toBe('#/routes');
    expect(crumb('#/section/s1')).toBe('#/sections');
  });

  it('is the last feed address shown, filter, sort and row included', () => {
    rememberList('#/activities?q=hill&sort=distance%3Adesc&id=a9');
    expect(crumb('#/activity/a9')).toBe('#/activities?q=hill&sort=distance%3Adesc&id=a9');
    expect(crumb('#/compare?ids=a1,a2')).toBe('#/activities?q=hill&sort=distance%3Adesc&id=a9');
  });

  vaultIt('keeps each list apart and ignores an address that is not a list', () => {
    rememberList('#/routes?sort=name%3Aasc');
    rememberList('#/activity/a1');
    expect(crumb('#/route/r1')).toBe('#/routes?sort=name%3Aasc');
    expect(crumb('#/activity/a1')).toBe('#/activities');
  });
});

describe('writeSelection', () => {
  it('writes a single selected id, which writeIds leaves out', () => {
    expect(writeSelection(['a1'])).toBe('a1');
    expect(readIds(writeSelection(['a1']))).toEqual(['a1']);
  });

  vaultIt('writes nothing for an empty selection and round-trips several', () => {
    expect(writeSelection([])).toBeNull();
    expect(readIds(writeSelection(['a b', 'c,d']))).toEqual(['a b', 'c,d']);
  });
});
