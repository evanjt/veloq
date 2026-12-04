/**
 * Scenario: an insight sheet's lead figure, an insight's named values and the stat
 * detail sheet each drew a value and its label by hand, each with its own roles.
 *
 * Expected behaviour: each is one `StatTile`, so the label takes the stats label role
 * and the value the tile's value line, while the printed value and the spoken label
 * stay what they were. A tile with no value speaks the absent word, never the dash.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import { initialiseI18n } from '@/i18n';
import { DataPointRow } from '@/features/insights/components/DataPointRow';
import { InsightHero } from '@/features/insights/components/content/InsightHero';
import { StatDetailSheet } from '@/features/activity/components/stats/StatDetailSheet';
import { ABSENT } from '@/shared/format/absent';
import { typography } from '@/theme';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

function labelRole(text: string) {
  const style = StyleSheet.flatten(screen.getByText(text).props.style as never) as {
    fontSize?: number;
    textTransform?: string;
  };
  return { fontSize: style.fontSize, textTransform: style.textTransform };
}

const STATS_LABEL = {
  fontSize: typography.statsLabel.fontSize,
  textTransform: typography.statsLabel.textTransform,
};

describe('the insight lead figure', () => {
  it('prints the value in the headline role over its label in the stats label role', async () => {
    await render(<InsightHero hero={{ label: 'Climbing load', value: 58, unit: 'pts' }} />);

    expect(screen.getByTestId('insight-hero-value')).toHaveTextContent('58 pts');
    const value = StyleSheet.flatten(screen.getByTestId('insight-hero-value').props.style);
    expect(value.fontSize).toBe(typography.headlineNumber.fontSize);
    expect(labelRole('Climbing load')).toEqual(STATS_LABEL);
    expect(screen.getByLabelText('Climbing load, 58 pts')).toBeTruthy();
  });
});

describe('an insight named value', () => {
  it('sets the label first and the value after it, and speaks the verdict', async () => {
    await render(
      <DataPointRow
        dataPoint={{ label: 'Climbing load', value: 7, unit: 'pts', context: 'good' }}
      />
    );

    expect(screen.getByText('7 pts')).toBeTruthy();
    expect(labelRole('Climbing load')).toEqual(STATS_LABEL);
    expect(screen.getByLabelText('Climbing load, 7 pts, Good')).toBeTruthy();
  });
});

describe('the stat detail sheet figure', () => {
  const stat = {
    title: 'Lantern hours',
    value: '412',
    unit: 'lm',
    icon: 'lightbulb-outline' as const,
    details: [{ label: 'Brightest', value: '980 lm' }],
  };

  it('prints the value in the headline role and speaks it with the title', async () => {
    await render(<StatDetailSheet stat={stat} isDark={false} onClose={() => undefined} />);

    expect(screen.getByTestId('stat-detail-value-value')).toHaveTextContent('412 lm');
    const value = StyleSheet.flatten(screen.getByTestId('stat-detail-value-value').props.style);
    expect(value.fontSize).toBe(typography.headlineNumber.fontSize);
    expect(screen.getByLabelText('Lantern hours, 412 lm')).toBeTruthy();
  });

  it('draws each detail as a named value, its label in the stats label role', async () => {
    await render(<StatDetailSheet stat={stat} isDark={false} onClose={() => undefined} />);

    expect(screen.getByTestId('stat-detail-row-0-value')).toHaveTextContent('980 lm');
    expect(labelRole('Brightest')).toEqual(STATS_LABEL);
    expect(screen.getByLabelText('Brightest, 980 lm')).toBeTruthy();
  });

  it('speaks the absent word for a stat with no value', async () => {
    await render(
      <StatDetailSheet
        stat={{ ...stat, value: ABSENT, unit: undefined }}
        isDark={false}
        onClose={() => undefined}
      />
    );

    expect(screen.getByTestId('stat-detail-value-value')).toHaveTextContent(ABSENT);
    expect(screen.getByLabelText('Lantern hours, No data')).toBeTruthy();
  });
});
