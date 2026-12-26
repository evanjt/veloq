/**
 * Scenario: the line under the scatter chart for one direction, with the record mark when the
 * engine judges that direction's best a record.
 *
 * Expected behaviour: a record draws the gold mark in the trophy metal, with no canvas, spoken as
 * the PR legend; a best that is not the record draws no mark.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';

import { i18n, initialiseI18n } from '@/i18n';
import { StatsRow } from '@/features/routes/components/section/StatsRow';
import { trophyMetal } from '@/theme';

beforeAll(async () => {
  await initialiseI18n('en-AU');
  await i18n.changeLanguage('en-AU');
});

describe('the stats row record mark', () => {
  it('draws the record as the gold mark, with no canvas, in the trophy metal', () => {
    render(<StatsRow direction="forward" bestIsRecord pointCount={3} isDark={false} />);

    expect(screen.queryByTestId('stats-row-trophy-forward-canvas')).toBeNull();
    expect(
      screen.getByTestId('stats-row-trophy-forward-glyph', { includeHiddenElements: true })
    ).toHaveStyle({
      color: trophyMetal(false).top,
    });
    expect(screen.getByRole('image', { name: 'PR' })).toBeTruthy();
  });

  vaultIt('shines the record as a new record when the engine says the best is recent', () => {
    render(
      <StatsRow direction="forward" bestIsRecord bestIsRecentRecord pointCount={3} isDark={false} />
    );

    expect(screen.getByTestId('stats-row-trophy-forward-canvas')).toBeTruthy();
    expect(screen.getByRole('image', { name: 'New personal record' })).toBeTruthy();
  });

  it('draws no mark when the direction best is not the record', () => {
    render(<StatsRow direction="reverse" bestIsRecord={false} pointCount={3} isDark={false} />);

    expect(screen.queryByTestId('stats-row-trophy-reverse')).toBeNull();
  });
});
