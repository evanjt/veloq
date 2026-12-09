/**
 * Scenario: the connect page is served from a host the athlete runs, and its
 * browser asks the relay to wake a phone.
 *
 * Expected behaviour: the relay answers the deployed page's origin always, and
 * adds the origins its operator lists. A malformed entry is ignored, never
 * widened to a wildcard.
 */

import { WAKE_ORIGINS, wakeOrigins } from '../../../oauth-proxy/src/link/wake';

describe('wakeOrigins', () => {
  it('is the deployed origin when none is configured', () => {
    expect(wakeOrigins(undefined)).toEqual([...WAKE_ORIGINS]);
    expect(wakeOrigins('')).toEqual([...WAKE_ORIGINS]);
  });

  it('adds each configured origin once, keeping the deployed one', () => {
    expect(
      wakeOrigins('https://connect.example.net, http://localhost:8080,https://connect.example.net')
    ).toEqual(['https://veloq.fit', 'https://connect.example.net', 'http://localhost:8080']);
  });

  it('ignores a wildcard, a path and a scheme that is not a web page', () => {
    expect(wakeOrigins('*, https://a.example.net/connect/, ftp://a.example.net, null')).toEqual([
      'https://veloq.fit',
    ]);
  });
});
