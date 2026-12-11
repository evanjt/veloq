/**
 * Scenario: the passes a section page compares are carried in the address and
 * compared.
 *
 * Expected behaviour: the selection round-trips through the hash as the `ids`
 * query, and a selection of one names no comparison.
 */

import {
  fromRoute,
  opening,
  pageOpening,
  toRoute,
  type PageState,
} from '../../../web/connect/routesList';
import { parse, write } from '../../../web/connect/router';

const onSection = (ids: string[]): PageState => ({
  ...pageOpening(),
  focus: 'sections',
  sections: { ...opening('sections', 's1'), ids },
});

describe('the section selection in the address', () => {
  it('round-trips the compared ids through the hash', () => {
    const hash = write(toRoute(onSection(['p2', 'x,y', 'p9'])));
    expect(hash).toContain('ids=');
    expect(fromRoute(parse(hash))?.sections.ids).toEqual(['p2', 'x,y', 'p9']);
  });

  vaultIt('names no comparison for a single pass, and writes no ids for it', () => {
    const hash = write(toRoute(onSection(['p2'])));
    expect(hash).not.toContain('ids=');
    expect(fromRoute(parse(hash))?.sections.ids).toEqual([]);
  });
});
