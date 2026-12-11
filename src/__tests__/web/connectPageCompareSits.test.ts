/**
 * Scenario: a compare address names what is compared and, for activities, the route it came from.
 *
 * Expected behaviour: the page sits under the list of what is compared, and the activity compare
 * reached from a route sits under that route; the address builders carry the origin.
 */

import { compareHref } from '../../../web/connect/compare';
import { forgetLists } from '../../../web/connect/listMemory';
import { pageFor } from '../../../web/connect/pages';
import { parse } from '../../../web/connect/router';

describe('where a compare page sits', () => {
  beforeEach(forgetLists);

  it('puts a sections compare under Sections', () => {
    const page = pageFor(parse('#/compare?kind=sections&ids=a,b'));
    expect(page.nav).toBe('sections');
    expect(page.parents.map((crumb) => crumb.href)).toEqual(['#/sections']);
  });

  it('puts an exercises compare under Strength', () => {
    const page = pageFor(parse('#/compare?kind=exercises&ids=a,b'));
    expect(page.nav).toBe('strength');
    expect(page.parents.map((crumb) => crumb.href)).toEqual(['#/strength']);
  });

  it('puts an activities compare under Activities', () => {
    const page = pageFor(parse('#/compare?ids=a,b'));
    expect(page.nav).toBe('feed');
    expect(page.parents.map((crumb) => crumb.href)).toEqual(['#/activities']);
  });

  it('puts an activities compare reached from a route under that route', () => {
    const page = pageFor(parse('#/compare?ids=a,b&from=route%3Ar1'));
    expect(page.nav).toBe('routes');
    expect(page.parents.map((crumb) => crumb.href)).toEqual(['#/routes', '#/route/r1']);
  });

  vaultIt('ignores an origin that is not a route', () => {
    const page = pageFor(parse('#/compare?ids=a,b&from=other%3Ar1'));
    expect(page.nav).toBe('feed');
  });

  it('writes the route an attempt compare came from', () => {
    expect(compareHref(['a', 'b'], undefined, { route: 'r 1' })).toBe(
      '#/compare?ids=a,b&from=route%3Ar%201'
    );
    expect(compareHref(['a', 'b'])).toBe('#/compare?ids=a,b');
  });

  vaultIt('marks the sidebar entry each kind of compare sits under', () => {
    expect(pageFor(parse('#/compare?kind=sections&ids=a,b')).nav).toBe('sections');
    expect(pageFor(parse('#/compare?kind=exercises&ids=a,b')).nav).toBe('strength');
    expect(pageFor(parse('#/compare?ids=a,b')).nav).toBe('feed');
  });
});
