/**
 * Scenario: a section ridden both ways, each direction with its own quickest attempt and its own
 * average, as the engine's read gives one line per direction.
 *
 * Expected behaviour: each direction's words carry its own best and its own average, the record
 * called PR and any other best called best, in the basis the chart plots.
 */

import { i18n, initialiseI18n } from '@/i18n';
import { directionLineText } from '@/features/routes/lib/directionLine';
import type { FfiDirectionLine } from 'veloqrs';

const t = i18n.t.bind(i18n);

beforeAll(async () => {
  await initialiseI18n('en-AU');
});

const forward: FfiDirectionLine = {
  bestTimeSecs: 409,
  bestEstimated: false,
  bestIsRecord: true,
  avgTimeSecs: 432,
};

const reverse: FfiDirectionLine = {
  bestTimeSecs: 418,
  bestEstimated: false,
  bestIsRecord: false,
  avgTimeSecs: 450,
};

describe('a direction line', () => {
  it('states each direction its own best and average', () => {
    expect(directionLineText(forward, 'time', true, t)).toBe('PR 6:49 · 7:12 avg');
    expect(directionLineText(reverse, 'time', true, t)).toBe('6:58 best · 7:30 avg');
  });

  it('reads a pace sport in the pace the engine wrote', () => {
    const paced: FfiDirectionLine = {
      ...forward,
      bestPaceText: { metricText: '4:52', imperialText: '7:50' },
      avgPaceText: { metricText: '5:09', imperialText: '8:17' },
    };

    expect(directionLineText(paced, 'pace', true, t)).toBe('PR 4:52 /km · 5:09 /km avg');
  });

  vaultIt('marks an estimated best and leaves out an average not read', () => {
    const estimated: FfiDirectionLine = {
      bestTimeSecs: 418,
      bestEstimated: true,
      bestIsRecord: false,
    };

    expect(directionLineText(estimated, 'time', true, t)).toBe('6:58 best, estimated');
  });
});
