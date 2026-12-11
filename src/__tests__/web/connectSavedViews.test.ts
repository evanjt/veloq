/**
 * Scenario: a page is at an address the athlete reached by hand, and a saved view holds the
 * address the page writes for the same state.
 *
 * Expected behaviour: a key the page leaves out as its default, an empty key and the order of
 * the keys do not make the view changed; a different period does.
 */

import {
  canonicalAddress,
  movedIds,
  sameAddress,
  viewChanged,
} from '../../../web/connect/savedViews';

const view = (address: string) => ({ id: 'v1', name: 'Base block', address, position: 0 });

describe('saved view address comparison', () => {
  it('ignores a default analysis key written out', () => {
    expect(viewChanged(view('#/fitness'), '#/fitness?range=last90Days&sport=Ride')).toBe(false);
  });

  it('ignores key order and empty keys', () => {
    expect(
      sameAddress(
        '#/activities?sport=run&range=last30Days',
        '#/activities?range=last30Days&sport=run&q='
      )
    ).toBe(true);
  });

  it('marks a different period as changed', () => {
    expect(viewChanged(view('#/fitness'), '#/fitness?range=last30Days')).toBe(true);
  });

  it('marks a different page as changed', () => {
    expect(viewChanged(view('#/fitness'), '#/insights')).toBe(true);
  });

  vaultIt('is never changed with no open view', () => {
    expect(viewChanged(null, '#/fitness?range=last30Days')).toBe(false);
  });

  it('keeps a custom range apart from a preset', () => {
    expect(canonicalAddress('#/fitness?from=2026-01-01&to=2026-02-01')).not.toBe(
      canonicalAddress('#/fitness')
    );
  });
});

describe('moving a view', () => {
  vaultIt('moves within the list and stops at either end', () => {
    expect(movedIds(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b']);
    expect(movedIds(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
    expect(movedIds(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c']);
  });

  vaultIt('leaves the list when the id is not in it', () => {
    expect(movedIds(['a', 'b'], 'z', 1)).toEqual(['a', 'b']);
  });
});
