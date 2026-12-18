/**
 * Scenario: the volume split lists antagonist pairs at different ratios.
 *
 * Expected behaviour: a split between two muscles has no better side, so each pair's badge and
 * the ratio draw neutral in both themes and name the measured band rather than a
 * verdict.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import { StrengthBalanceView } from '@/features/strength/components/StrengthBalanceView';
import { formatBalanceRatio, type BalanceCopyKey } from '@/features/strength/lib/formatting';
import { i18n, initialiseI18n } from '@/i18n';
import { typography, verdict } from '@/theme';
import type { StrengthBalancePair } from '@/types';

let mockIsDark = false;
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: mockIsDark }) }));

function pair(
  id: string,
  left: number,
  right: number,
  status: StrengthBalancePair['status']
): StrengthBalancePair {
  return {
    id,
    label: `${id} pair`,
    leftSlug: `${id}-left`,
    rightSlug: `${id}-right`,
    leftLabel: `${id} left`,
    rightLabel: `${id} right`,
    leftWeightedSets: left,
    rightWeightedSets: right,
    dominantSlug: `${id}-left`,
    dominantLabel: `${id} left`,
    ratio: right > 0 ? left / right : null,
    status,
  };
}

const WIDE = pair('wide', 12, 5, 'imbalanced');
const MIDDLE = pair('middle', 8, 5, 'watch');
const CLOSE = pair('close', 11, 10, 'balanced');
const ONE_SIDED = pair('lone', 6, 0, 'one-sided');
const PAIRS = [WIDE, MIDDLE, CLOSE, ONE_SIDED];

const POLARITY_RUNGS = ['negative', 'caution', 'positive'] as const;

function polarityTones(isDark: boolean): string[] {
  return POLARITY_RUNGS.map((rung) => (isDark ? verdict[rung].dark : verdict[rung].light));
}

function drawnColours(): string[] {
  const nodes = screen.UNSAFE_root.findAll(
    (node) => typeof node.type === 'string' && node.props.style != null
  );
  return nodes.flatMap((node) => {
    const style = StyleSheet.flatten(node.props.style) ?? {};
    return [style.color, style.backgroundColor].filter(
      (value): value is string => typeof value === 'string'
    );
  });
}

beforeAll(async () => {
  await initialiseI18n();
});

describe('the volume split card', () => {
  it('titles itself with the card header, its explanation at the trailing edge', async () => {
    await render(<StrengthBalanceView visibleBalancePairs={[WIDE]} minBalanceWeightedSets={4} />);
    const title = i18n.t('insights.strengthBalance.volumeSplit') as string;
    const heading = screen.getByRole('header', { name: title });
    expect(StyleSheet.flatten(heading.props.style).fontSize).toBe(typography.cardTitle.fontSize);
    expect(screen.getByTestId('strength-volume-split-header')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: i18n.t('strength.pairsInfoTitle') as string })
    ).toBeTruthy();
  });

  it('draws each pair ratio once, with no restated sentence or footnote', async () => {
    await render(
      <StrengthBalanceView visibleBalancePairs={[WIDE, MIDDLE]} minBalanceWeightedSets={4} />
    );
    const copy = (key: BalanceCopyKey) => i18n.t(key) as string;
    expect(screen.getAllByText(formatBalanceRatio(WIDE, copy))).toHaveLength(1);
    expect(screen.queryByText(i18n.t('strength.balanceFootnote'))).toBeNull();
  });
});

describe.each([false, true])('the volume split with isDark=%s', (isDark) => {
  beforeEach(() => {
    mockIsDark = isDark;
  });

  it('draws no pair or ratio in a verdict polarity', async () => {
    await render(<StrengthBalanceView visibleBalancePairs={PAIRS} minBalanceWeightedSets={4} />);
    const tones = polarityTones(isDark).map((tone) => tone.toLowerCase());
    for (const colour of drawnColours()) {
      const base = colour.toLowerCase().slice(0, 7);
      expect(tones).not.toContain(base);
    }
  });

  it('draws each ratio no smaller than the card title above it', async () => {
    await render(<StrengthBalanceView visibleBalancePairs={PAIRS} minBalanceWeightedSets={4} />);
    const titleSize = StyleSheet.flatten(
      screen.getByText(i18n.t('insights.strengthBalance.volumeSplit') as string).props.style
    ).fontSize;
    const copy = (key: BalanceCopyKey) => i18n.t(key) as string;
    const ratio = screen.getByText(formatBalanceRatio(WIDE, copy));
    expect(StyleSheet.flatten(ratio.props.style).fontSize).toBeGreaterThanOrEqual(titleSize);
  });

  it('shows no band caption on a pair, the ratio alone, with the bands in the (i) sheet', async () => {
    await render(<StrengthBalanceView visibleBalancePairs={PAIRS} minBalanceWeightedSets={4} />);
    const bands = [
      'insights.strengthBalance.bandLow',
      'insights.strengthBalance.bandMiddle',
      'insights.strengthBalance.bandHigh',
    ] as const;
    for (const band of bands) {
      expect(screen.queryByText(i18n.t(band))).toBeNull();
    }
    for (const judgement of ['Imbalanced', 'Watch', 'Balanced']) {
      expect(screen.queryByText(judgement)).toBeNull();
    }
  });
});
