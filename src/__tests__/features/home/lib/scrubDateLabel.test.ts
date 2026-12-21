/**
 * Scenario: scrubbing either summary-card sparkline shows the date under the
 * crosshair.
 *
 * Expected behaviour: both spell it in the athlete's chosen language. The HRV
 * sparkline passed no locale at all, so it read the device's while the fitness
 * one beside it read the app's, and the two disagreed for anyone whose app
 * language is not their device's.
 */

import { changeLanguage, initialiseI18n } from '@/i18n';
import { scrubDateLabel } from '@/features/home/lib/scrubDateLabel';

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

describe('the date label under a sparkline crosshair', () => {
  it('crosses a month boundary going back', async () => {
    await changeLanguage('en-AU');

    expect(scrubDateLabel(20, new Date(2026, 2, 14))).toBe('22 Feb');
  });
});
