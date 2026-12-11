/**
 * Scenario: the analysis pages share one period, comparison period and sport through the address.
 *
 * Expected behaviour: an address yields its scope; the address of another analysis page carries
 * it, including keys the page does not use; a default scope writes no query; an unknown sport
 * falls back to the default; a page outside the analysis group gets no scope.
 */

import { parse, write } from '../../../web/connect/router';
import { carryScope, readScope, writeScope } from '../../../web/connect/scope';
import { pageHref } from '../../../web/connect/palette';

describe('the analysis scope', () => {
  it('reads a custom range and a sport from an address', () => {
    const scope = readScope(parse('#/fitness?from=2026-01-01&to=2026-02-01&sport=Run'));
    expect(scope.period).toEqual({ kind: 'custom', from: '2026-01-01', to: '2026-02-01' });
    expect(scope.sport).toBe('Run');
    expect(scope.compare).toBeNull();
  });

  it('carries the period and sport to another analysis page', () => {
    const to = carryScope(parse('#/fitness?range=last12Months&sport=Run'), parse('#/insights'));
    expect(write(to)).toBe('#/insights?range=last12Months&sport=Run');
  });

  vaultIt('hands on a sport the page it came from ignores', () => {
    const there = carryScope(parse('#/insights?sport=Swim'), parse('#/fitness'));
    const back = carryScope(there, parse('#/insights'));
    expect(write(back)).toBe('#/insights?sport=Swim');
  });

  it('carries a comparison period', () => {
    const scope = readScope(parse('#/fitness?cmpRange=lastYear'));
    expect(scope.compare).toEqual({ kind: 'preset', id: 'lastYear' });
    expect(write(writeScope(parse('#/insights'), scope))).toBe('#/insights?cmpRange=lastYear');
  });

  vaultIt('writes no query for the default scope', () => {
    expect(write(writeScope(parse('#/fitness?sport=Run'), readScope(parse('#/fitness'))))).toBe(
      '#/fitness'
    );
  });

  vaultIt('falls back to the default sport for an unknown one', () => {
    expect(readScope(parse('#/fitness?sport=Kayak')).sport).toBe('Ride');
  });

  vaultIt('leaves the address of a page outside the group as given', () => {
    const to = parse('#/routes');
    expect(carryScope(parse('#/fitness?range=last12Months'), to)).toEqual(to);
  });

  vaultIt('keeps the scope for a keyboard jump between analysis pages', () => {
    expect(pageHref('insights', parse('#/fitness?range=last12Months'))).toBe(
      '#/insights?range=last12Months'
    );
  });
});
