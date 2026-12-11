/**
 * Scenario: the Fitness & Fatigue chart is the one readout of the day's loads on the fitness tab.
 *
 * Expected behaviour: the corner carries form and the ramp for the newest or the pinned day, a
 * pinned day with no row reads the absent mark, eFTP marks draw in the power colour, the legend
 * items are switches, and the plot steps by accessibility action.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';

import { FitnessChart } from '@/features/fitness/components/FitnessChart';
import { formZoneColor } from '@/features/fitness/lib';
import type { EftpChange } from '@/features/fitness/lib/eftpChanges';
import { TriangleMark } from '@/shared/charts/ChartMarks';
import { ABSENT } from '@/shared/format/absent';
import { formatShortDate } from '@/shared/format/format';
import { colors, darkColors } from '@/theme';
import type { WellnessData } from '@/types';
import { statedForm } from '../__shared__/statedForm';

jest.mock('@/i18n', () => ({
  ...jest.requireActual('@/i18n'),
  i18n: { t: (key: string) => key },
}));

const mockScheme = { current: 'light' as 'light' | 'dark' };
jest.mock('@/shared/app/ThemeProvider', () => ({
  ...jest.requireActual('@/shared/app/ThemeProvider'),
  useResolvedColorScheme: () => mockScheme.current,
}));

const CORNER_DAYS = [
  { id: '2026-04-01', ctl: 40, atl: 48, rampRate: -1.25, formZone: 'greyZone', formText: '-8' },
  { id: '2026-04-02', ctl: 41, atl: 49, formZone: 'greyZone', formText: '-8' },
  { id: '2026-04-04', ctl: 50.5, atl: 40.4, rampRate: 6.2, formZone: 'fresh', formText: '+11' },
] as WellnessData[];

// The same first day as the engine states it for an athlete who reads form as a share of fitness.
const CORNER_PERCENT_DAYS = [
  { id: '2026-04-01', ctl: 40, atl: 48, formZone: 'optimal', formText: '-20%' },
] as WellnessData[];

function colourOf(node: ReactTestInstance) {
  return StyleSheet.flatten(node.props.style).color;
}

function fillOf(node: ReactTestInstance) {
  return StyleSheet.flatten(node.props.style).backgroundColor;
}

describe('the fitness chart corner', () => {
  it("reads the newest day's form and ramp with nothing pinned", async () => {
    const tree = await render(<FitnessChart data={CORNER_DAYS} />);

    expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('+11', { exact: true });
    expect(tree.getByTestId('fitness-ramp-value')).toHaveTextContent('+6.2 fitnessScreen.perWeek', {
      exact: true,
    });
  });

  it("follows the pinned day's own form and ramp", async () => {
    const tree = await render(<FitnessChart data={CORNER_DAYS} selectedDate="2026-04-01" />);

    expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('-8', { exact: true });
    expect(tree.getByTestId('fitness-ramp-value')).toHaveTextContent('-1.3 fitnessScreen.perWeek', {
      exact: true,
    });
  });

  vaultIt('keys form to its zone by a swatch, with the number in text colour', async () => {
    const tree = await render(<FitnessChart data={CORNER_DAYS} selectedDate="2026-04-01" />);

    expect(colourOf(tree.getByTestId('fitness-form-value'))).toBe(colors.textPrimary);
    expect(fillOf(tree.getByTestId('fitness-form-key'))).toBe(formZoneColor('greyZone', false));
  });

  it('prints the percentage of fitness the engine stated, with its zone', async () => {
    const tree = await render(
      <FitnessChart data={CORNER_PERCENT_DAYS} selectedDate="2026-04-01" />
    );

    expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('-20%', { exact: true });
    expect(fillOf(tree.getByTestId('fitness-form-key'))).toBe(formZoneColor('optimal', false));
  });

  it('shows no ramp on a day that logs none', async () => {
    const tree = await render(<FitnessChart data={CORNER_DAYS} selectedDate="2026-04-02" />);

    expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('-8', { exact: true });
    expect(tree.queryByTestId('fitness-ramp-value')).toBeNull();
  });

  it('reads the absent mark for form and shows no ramp on a pinned day with no row', async () => {
    const tree = await render(<FitnessChart data={CORNER_DAYS} selectedDate="2026-04-03" />);

    expect(tree.getByTestId('fitness-form-value')).toHaveTextContent(ABSENT, { exact: true });
    expect(tree.queryByTestId('fitness-form-key')).toBeNull();
    expect(tree.queryByTestId('fitness-ramp-value')).toBeNull();
  });

  vaultIt('moves with the pin and back to the newest day', async () => {
    const tree = await render(<FitnessChart data={CORNER_DAYS} selectedDate="2026-04-01" />);
    expect(tree.getByTestId('fitness-ramp-value')).toHaveTextContent('-1.3 fitnessScreen.perWeek', {
      exact: true,
    });

    await tree.rerender(<FitnessChart data={CORNER_DAYS} selectedDate={null} />);

    expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('+11', { exact: true });
    expect(tree.getByTestId('fitness-ramp-value')).toHaveTextContent('+6.2 fitnessScreen.perWeek', {
      exact: true,
    });
  });
});

const PINNED_DAYS: WellnessData[] = [
  {
    id: '2026-03-01',
    ctl: 40,
    atl: 50,
    fitnessText: '40',
    fatigueText: '50',
    formZone: 'greyZone',
    formText: '-10',
  },
  {
    id: '2026-03-02',
    ctl: 41,
    atl: 49,
    fitnessText: '41',
    fatigueText: '49',
    formZone: 'greyZone',
    formText: '-8',
  },
  {
    id: '2026-03-04',
    ctl: 60,
    atl: 40,
    fitnessText: '60',
    fatigueText: '40',
    formZone: 'fresh',
    formText: '+20',
  },
] as WellnessData[];

// The same days as the engine states them for an athlete who reads form as a share of fitness.
const PINNED_PERCENT_DAYS: WellnessData[] = [
  {
    id: '2026-03-01',
    ctl: 40,
    atl: 50,
    fitnessText: '40',
    fatigueText: '50',
    formZone: 'optimal',
    formText: '-25%',
  },
  {
    id: '2026-03-02',
    ctl: 41,
    atl: 49,
    fitnessText: '41',
    fatigueText: '49',
    formZone: 'optimal',
    formText: '-20%',
  },
  {
    id: '2026-03-04',
    ctl: 60,
    atl: 40,
    fitnessText: '60',
    fatigueText: '40',
    formZone: 'transition',
    formText: '+33%',
  },
  // No fitness to divide by: the engine states no form for the day.
  { id: '2026-03-05', ctl: 0, atl: 12, fitnessText: '0', fatigueText: '12' },
] as WellnessData[];

/** 3 March sits between two rows and has none of its own. */
const MISSING = '2026-03-03';

describe('the fitness chart header on a pinned day with no row', () => {
  it('reads the absent mark rather than the newest day', async () => {
    const tree = await render(<FitnessChart data={PINNED_DAYS} selectedDate={MISSING} />);

    expect(tree.getByTestId('fitness-ctl-value')).toHaveTextContent(ABSENT, { exact: true });
    expect(tree.getByTestId('fitness-atl-value')).toHaveTextContent(ABSENT, { exact: true });
  });

  it('reads the absent mark rather than the day selected before it', async () => {
    const tree = await render(<FitnessChart data={PINNED_DAYS} selectedDate="2026-03-02" />);
    expect(tree.getByTestId('fitness-ctl-value')).toHaveTextContent('41');

    await tree.rerender(<FitnessChart data={PINNED_DAYS} selectedDate={MISSING} />);

    expect(tree.getByTestId('fitness-ctl-value')).toHaveTextContent(ABSENT, { exact: true });
    expect(tree.getByTestId('fitness-atl-value')).toHaveTextContent(ABSENT, { exact: true });
  });

  it('still reads the pinned day when it has a row', async () => {
    const tree = await render(<FitnessChart data={PINNED_DAYS} selectedDate="2026-03-01" />);

    expect(tree.getByTestId('fitness-ctl-value')).toHaveTextContent('40');
  });
});

describe('the readout form on a pinned day with no row', () => {
  it("reads the absent mark and names no zone rather than the newest day's", async () => {
    const tree = await render(<FitnessChart data={PINNED_DAYS} selectedDate={MISSING} />);

    expect(tree.getByTestId('fitness-form-value')).toHaveTextContent(ABSENT, { exact: true });
    expect(tree.queryByTestId('fitness-form-zone')).toBeNull();
  });

  it('reads the absent mark rather than the day selected before it', async () => {
    const tree = await render(<FitnessChart data={PINNED_DAYS} selectedDate="2026-03-02" />);
    expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('-8');

    await tree.rerender(<FitnessChart data={PINNED_DAYS} selectedDate={MISSING} />);

    expect(tree.getByTestId('fitness-form-value')).toHaveTextContent(ABSENT, { exact: true });
    expect(tree.queryByTestId('fitness-form-zone')).toBeNull();
  });
});

describe('the readout form zone', () => {
  // -8 on fitness 41 is about -20 per cent: optimal as a percentage, grey in
  // absolute TSB. The chart shows whichever the engine stated.
  it('follows the percentage the engine stated', async () => {
    const tree = await render(
      <FitnessChart data={PINNED_PERCENT_DAYS} selectedDate="2026-03-02" />
    );

    expect(tree.getByTestId('fitness-form-zone')).toHaveTextContent('formZones.optimal');
  });

  it('stays on absolute TSB when the engine stated that', async () => {
    const tree = await render(<FitnessChart data={PINNED_DAYS} selectedDate="2026-03-02" />);

    expect(tree.getByTestId('fitness-form-zone')).toHaveTextContent('formZones.greyZone');
  });
});

describe('the readout form under form as a percentage', () => {
  it('prints the percentage the zone was judged on', async () => {
    const tree = await render(
      <FitnessChart data={PINNED_PERCENT_DAYS} selectedDate="2026-03-02" />
    );

    expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('-20%');
    expect(tree.getByTestId('fitness-form-zone')).toHaveTextContent('formZones.optimal');
  });

  it('shows no number and no zone for a day the engine stated none for', async () => {
    const tree = await render(
      <FitnessChart data={PINNED_PERCENT_DAYS} selectedDate="2026-03-05" />
    );

    expect(tree.getByTestId('fitness-form-value')).toHaveTextContent(ABSENT, { exact: true });
    expect(tree.queryByTestId('fitness-form-zone')).toBeNull();
  });
});

const EFTP_DAYS = [
  { id: '2026-04-01', ctl: 40, atl: 48 },
  { id: '2026-04-02', ctl: 41, atl: 49 },
  { id: '2026-04-03', ctl: 42, atl: 47 },
] as WellnessData[];

const MARKS: EftpChange[] = [
  { date: '2026-04-02', eftp: 251, delta: 6, activityId: 'a1', activityName: 'Hill repeats' },
];

afterEach(() => {
  mockScheme.current = 'light';
});

describe('the eFTP marks on the fitness chart', () => {
  vaultIt.each([
    ['light', colors.chartFtp, colors.fitness],
    ['dark', darkColors.chartFtp, darkColors.fitness],
  ] as const)('draw in the power colour in %s', async (scheme, power, fitnessLine) => {
    mockScheme.current = scheme;
    const tree = await render(<FitnessChart data={EFTP_DAYS} markers={MARKS} />);
    const plot = tree.getByTestId('fitness-chart-surface');
    const canvas = plot.findAll((node) => node.type === View && Boolean(node.props.onLayout))[0];
    await act(() =>
      fireEvent(canvas, 'layout', { nativeEvent: { layout: { width: 360, height: 200 } } })
    );

    const marks = tree.UNSAFE_queryAllByType(TriangleMark);
    expect(marks).toHaveLength(1);
    expect(marks[0].props.color).toBe(power);
    expect(marks[0].props.color).not.toBe(fitnessLine);
  });
});

const LEGEND_DAYS = [
  { id: '2026-04-01', ctl: 40, atl: 48 },
  { id: '2026-04-02', ctl: 41, atl: 49 },
] as WellnessData[];

describe('the fitness chart legend', () => {
  vaultIt.each(['fitness.fitnessCTL', 'fitness.fatigueATL'])(
    'exposes %s as a switch',
    async (name) => {
      const tree = await render(<FitnessChart data={LEGEND_DAYS} />);
      const item = () => tree.getByRole('switch', { name });

      expect(item().props.accessibilityState).toMatchObject({ checked: true });
      expect(item().props.accessibilityState.selected).toBeUndefined();
      await fireEvent.press(item());
      expect(item().props.accessibilityState).toMatchObject({ checked: false });
      await fireEvent.press(item());
      expect(item().props.accessibilityState).toMatchObject({ checked: true });
    }
  );
});

const STEPPING_DAYS = statedForm([
  { id: '2026-04-01', ctl: 40, atl: 48 },
  { id: '2026-04-02', ctl: 41, atl: 49 },
  { id: '2026-04-03', ctl: 43, atl: 55 },
]);

const step = (el: Parameters<typeof fireEvent>[0], actionName: string) =>
  fireEvent(el, 'accessibilityAction', { nativeEvent: { actionName } });

describe('stepping the fitness chart', () => {
  vaultIt(
    'is one adjustable element whose value names the stepped day and its values',
    async () => {
      const onDateSelect = jest.fn();
      const tree = await render(<FitnessChart data={STEPPING_DAYS} onDateSelect={onDateSelect} />);
      const surface = tree.getByTestId('fitness-chart-surface');

      expect(surface.props.accessibilityRole).toBe('adjustable');
      expect(surface.props.accessible).toBe(true);

      await step(surface, 'increment');
      await step(surface, 'increment');

      const value = tree.getByTestId('fitness-chart-surface').props.accessibilityValue.text;
      expect(value).toContain(formatShortDate('2026-04-02'));
      expect(value).toContain('metrics.fitness 41');
      expect(value).toContain('metrics.fatigue 49');
      expect(value).toContain('metrics.form -8');
      expect(onDateSelect).toHaveBeenLastCalledWith('2026-04-02');
      expect(tree.getByTestId('fitness-ctl-value')).toHaveTextContent('41');
    }
  );

  vaultIt('names the newest day when stepped back from rest', async () => {
    const tree = await render(<FitnessChart data={STEPPING_DAYS} />);

    await step(tree.getByTestId('fitness-chart-surface'), 'decrement');

    const value = tree.getByTestId('fitness-chart-surface').props.accessibilityValue.text;
    expect(value).toContain(formatShortDate('2026-04-03'));
    expect(value).toContain('metrics.fitness 43');
  });
});
