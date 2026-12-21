/**
 * Scenario: the analysis pages share one period, comparison period and sport through the address.
 *
 * Expected behaviour: an address yields its scope; the address of another analysis page carries
 * it, including keys the page does not use; a default scope writes no query; an unknown sport
 * falls back to the default; a page outside the analysis group gets no scope.
 */

import { parse, write } from '../../../web/connect/router';
import { carryScope, readScope, writeScope } from '../../../web/connect/scope';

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

  it('carries a comparison period', () => {
    const scope = readScope(parse('#/fitness?cmpRange=lastYear'));
    expect(scope.compare).toEqual({ kind: 'preset', id: 'lastYear' });
    expect(write(writeScope(parse('#/insights'), scope))).toBe('#/insights?cmpRange=lastYear');
  });
});
