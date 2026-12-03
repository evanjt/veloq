/**
 * Scenario: a direction's stats row under the chart, for a direction whose best the
 * engine judges a record or not.
 *
 * Expected behaviour: the row names the direction and draws the trophy for a record only.
 * It states no count, average or best, nor whether the best is estimated: the card's Peek and
 * the direction lines state those once.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import { initialiseI18n } from '@/i18n';
import { StatsRow } from '@/features/routes/components/section/StatsRow';

const stats = { avgTime: 245, lastActivity: null, count: 2, avgSpeed: null, outsideBandCount: 0 };

function row(bestIsRecord: boolean) {
  return render(
    <StatsRow
      direction="forward"
      stats={stats}
      bestIsRecord={bestIsRecord}
      pointCount={2}
      isDark={false}
    />
  );
}

describe('StatsRow', () => {
  beforeAll(async () => {
    await initialiseI18n('en-AU');
  });

  it('draws the trophy for a record and none for another best', async () => {
    const record = await row(true);
    expect(record.getByTestId('stats-row-trophy-forward')).toBeTruthy();
    record.unmount();

    const other = await row(false);
    expect(other.queryByTestId('stats-row-trophy-forward')).toBeNull();
  });

  it('states no best, average or count', async () => {
    const { toJSON, queryByTestId } = await row(true);
    const out = JSON.stringify(toJSON());

    expect(queryByTestId('stats-row-best-forward')).toBeNull();
    expect(queryByTestId('stats-row-count-forward')).toBeNull();
    expect(out).not.toContain('4:05');
    expect(out).not.toContain('avg');
  });

  vaultIt('shows the omitted distance-band attempts', async () => {
    const { getByTestId } = await render(
      <StatsRow
        direction="forward"
        stats={{ ...stats, outsideBandCount: 1 }}
        bestIsRecord
        pointCount={3}
        isDark={false}
      />
    );

    expect(getByTestId('stats-row-outside-band-forward')).toBeTruthy();
  });
});
