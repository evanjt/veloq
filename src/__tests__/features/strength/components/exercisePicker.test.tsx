/**
 * Scenario: choosing an exercise by body part, equipment and name.
 * Expected behaviour: a first tap on the body selects a region, a second tap in it a muscle,
 * a hold on a muscle picks that muscle in one gesture, an equipment chip narrows further,
 * clearing the filter line restores the list, and each
 * row shows the engine's last-done days. The engine is a fake that narrows a fixed catalogue.
 */

import React from 'react';
import { Dimensions, Keyboard } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { ExercisePicker } from '@/features/strength/components/ExercisePicker';

const MUSCLES = [
  { slug: 'biceps', region: 'arms' },
  { slug: 'triceps', region: 'arms' },
  { slug: 'chest', region: 'chest' },
];

const CATALOGUE = [
  { key: 'barbell_curl', muscle: 'biceps', region: 'arms', equipment: 'barbell', days: 3 },
  { key: 'dumbbell_curl', muscle: 'biceps', region: 'arms', equipment: 'dumbbell', days: 127 },
  { key: 'dumbbell_triceps_extension', muscle: 'triceps', region: 'arms', equipment: 'dumbbell' },
  { key: 'barbell_bench_press', muscle: 'chest', region: 'chest', equipment: 'barbell' },
];

jest.mock('veloqrs', () => {
  const stub = require('@/__tests__/__shared__/veloqrsStub').withOverrides();
  stub.strength.getExercisePickerData.mockImplementation(
    (
      equipment: string[],
      region: string | undefined,
      muscle: string | undefined,
      query: string
    ) => ({
      equipment: ['barbell', 'dumbbell'],
      muscles: MUSCLES,
      rows: CATALOGUE.filter(
        (e) =>
          (equipment.length === 0 || equipment.includes(e.equipment)) &&
          (!region || e.region === region) &&
          (!muscle || e.muscle === muscle) &&
          e.key.includes(query)
      ).map((e, i) => ({
        category: i,
        name: 0,
        labelKey: e.key,
        displayName: e.key,
        equipment: e.equipment,
        lastDoneDays: e.days,
        usuallyNext: false,
      })),
    })
  );
  return stub;
});

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({ subscribe: () => () => {} }),
}));

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${params.count}` : key),
  }),
}));

jest.mock('@/features/strength/components/BodyPairWithLoupe', () => {
  const { Pressable, View } = require('react-native');
  // A hold reaches the picker through onMuscleScrub and falls back to onMuscleTap, as the
  // real pair does, so a picker that passes no scrub handler still gets a press.
  return {
    BodyPairWithLoupe: ({
      tappableSlugs,
      onMuscleTap,
      onMuscleScrub,
    }: {
      tappableSlugs: Set<string>;
      onMuscleTap: (slug: string) => void;
      onMuscleScrub?: (slug: string) => void;
    }) => (
      <>
        {[...tappableSlugs].map((slug) => (
          <View key={slug}>
            <Pressable testID={`body-${slug}`} onPress={() => onMuscleTap(slug)} />
            <Pressable
              testID={`scrub-${slug}`}
              onPress={() => (onMuscleScrub ?? onMuscleTap)(slug)}
            />
          </View>
        ))}
      </>
    ),
  };
});

type Json = { props?: { testID?: string }; children?: unknown } | string | null;

// Every testID in the rendered tree, in drawing order.
function testIds(node: Json | Json[]): string[] {
  if (!node || typeof node === 'string') return [];
  if (Array.isArray(node)) return node.flatMap(testIds);
  const own = node.props?.testID ? [node.props.testID] : [];
  return [...own, ...testIds(node.children as Json[])];
}

const keys = () =>
  screen
    .queryAllByTestId(/^picker-row-/)
    .map((node) => String(node.props.testID).replace('picker-row-', ''));

describe('the exercise picker', () => {
  it('puts the search field before the equipment chips and the body at a large text size', async () => {
    const get = Dimensions.get.bind(Dimensions);
    const spy = jest
      .spyOn(Dimensions, 'get')
      .mockImplementation((dim) => ({ ...get(dim), fontScale: 2 }));
    await render(<ExercisePicker gender="male" onPick={jest.fn()} />);
    const tree = testIds(screen.toJSON());
    spy.mockRestore();

    expect(tree.indexOf('picker-search')).toBeGreaterThan(-1);
    expect(tree.indexOf('picker-search')).toBeLessThan(tree.indexOf('picker-equipment-barbell'));
  });

  it('keeps the chips first at the default text size', async () => {
    await render(<ExercisePicker gender="male" onPick={jest.fn()} />);
    const tree = testIds(screen.toJSON());

    expect(tree.indexOf('picker-equipment-barbell')).toBeLessThan(tree.indexOf('picker-search'));
  });

  it('narrows by region, muscle and equipment, and clears with the filter line', async () => {
    const onPick = jest.fn();
    await render(<ExercisePicker gender="male" onPick={onPick} />);
    expect(keys()).toHaveLength(4);

    await fireEvent.press(screen.getByTestId('body-biceps'));
    expect(keys()).toEqual(['barbell_curl', 'dumbbell_curl', 'dumbbell_triceps_extension']);
    expect(screen.getByTestId('picker-filter-line')).toHaveTextContent(
      'strength.picker.regions.arms'
    );

    await fireEvent.press(screen.getByTestId('body-biceps'));
    expect(keys()).toEqual(['barbell_curl', 'dumbbell_curl']);
    expect(screen.getByTestId('picker-filter-line')).toHaveTextContent(
      'strength.picker.regions.arms · strength.muscles.biceps'
    );

    await fireEvent.press(screen.getByTestId('picker-equipment-dumbbell'));
    expect(keys()).toEqual(['dumbbell_curl']);

    await fireEvent.press(screen.getByTestId('picker-filter-line'));
    expect(keys()).toEqual(['dumbbell_curl', 'dumbbell_triceps_extension']);
    expect(screen.queryByTestId('picker-filter-line')).toBeNull();

    await fireEvent.press(screen.getByTestId('picker-equipment-dumbbell'));
    expect(keys()).toHaveLength(4);
  });

  it('shows the engine last-done days and adds an exercise with one tap', async () => {
    const onPick = jest.fn();
    await render(<ExercisePicker gender="female" onPick={onPick} />);

    expect(screen.getByTestId('picker-last-done-barbell_curl')).toHaveTextContent(
      'strength.picker.daysAgo:3'
    );
    expect(screen.getByTestId('picker-last-done-dumbbell_curl')).toHaveTextContent(
      'strength.picker.daysAgo:127'
    );
    expect(screen.queryByTestId('picker-last-done-barbell_bench_press')).toBeNull();

    await fireEvent.press(screen.getByTestId('picker-row-barbell_curl'));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ labelKey: 'barbell_curl' }));
  });

  it('moves the selection when a muscle in another region is tapped', async () => {
    await render(<ExercisePicker gender="male" onPick={jest.fn()} />);
    await fireEvent.press(screen.getByTestId('body-biceps'));
    await fireEvent.press(screen.getByTestId('body-chest'));
    expect(keys()).toEqual(['barbell_bench_press']);
  });

  it('a hold on a muscle picks that muscle in one gesture', async () => {
    await render(<ExercisePicker gender="male" onPick={jest.fn()} />);
    await fireEvent.press(screen.getByTestId('scrub-biceps'));
    expect(keys()).toEqual(['barbell_curl', 'dumbbell_curl']);
    expect(screen.getByTestId('picker-filter-line')).toHaveTextContent(
      'strength.picker.regions.arms · strength.muscles.biceps'
    );
  });

  vaultIt('a hold on the selected muscle keeps it selected', async () => {
    await render(<ExercisePicker gender="male" onPick={jest.fn()} />);
    await fireEvent.press(screen.getByTestId('scrub-biceps'));
    await fireEvent.press(screen.getByTestId('scrub-biceps'));
    expect(keys()).toEqual(['barbell_curl', 'dumbbell_curl']);
    expect(screen.getByTestId('picker-filter-line')).toHaveTextContent(
      'strength.picker.regions.arms · strength.muscles.biceps'
    );
  });

  vaultIt('a hold on a muscle in another region moves the region and the muscle', async () => {
    await render(<ExercisePicker gender="male" onPick={jest.fn()} />);
    await fireEvent.press(screen.getByTestId('scrub-biceps'));
    await fireEvent.press(screen.getByTestId('scrub-chest'));
    expect(keys()).toEqual(['barbell_bench_press']);
    expect(screen.getByTestId('picker-filter-line')).toHaveTextContent(
      'strength.picker.regions.chest · strength.muscles.chest'
    );
  });

  vaultIt('a tap then a tap in the same region still selects one muscle', async () => {
    await render(<ExercisePicker gender="male" onPick={jest.fn()} />);
    await fireEvent.press(screen.getByTestId('body-biceps'));
    await fireEvent.press(screen.getByTestId('body-biceps'));
    expect(keys()).toEqual(['barbell_curl', 'dumbbell_curl']);
    expect(screen.getByTestId('picker-filter-line')).toHaveTextContent(
      'strength.picker.regions.arms · strength.muscles.biceps'
    );
  });

  vaultIt('the filter line clears a held selection', async () => {
    await render(<ExercisePicker gender="male" onPick={jest.fn()} />);
    await fireEvent.press(screen.getByTestId('scrub-biceps'));
    await fireEvent.press(screen.getByTestId('picker-filter-line'));
    expect(keys()).toHaveLength(4);
    expect(screen.queryByTestId('picker-filter-line')).toBeNull();
  });

  it('gives the body pair up while the keyboard is open, so the results show above the keyboard', async () => {
    const listeners = new Map<string, (() => void)[]>();
    const addListener = jest.spyOn(Keyboard, 'addListener').mockImplementation(((
      name: string,
      listener: () => void
    ) => {
      listeners.set(name, [...(listeners.get(name) ?? []), listener]);
      return { remove: () => {} };
    }) as never);
    const emit = (name: 'keyboardDidShow' | 'keyboardDidHide') =>
      act(() => (listeners.get(name) ?? []).forEach((listener) => listener()));

    try {
      await render(<ExercisePicker gender="male" onPick={jest.fn()} />);
      expect(screen.getByTestId('body-biceps')).toBeTruthy();

      emit('keyboardDidShow');
      expect(screen.queryByTestId('body-biceps')).toBeNull();
      await fireEvent.changeText(screen.getByTestId('picker-search'), 'curl');
      expect(keys()).toEqual(['barbell_curl', 'dumbbell_curl']);

      emit('keyboardDidHide');
      expect(screen.getByTestId('body-biceps')).toBeTruthy();
      expect(keys()).toEqual(['barbell_curl', 'dumbbell_curl']);
    } finally {
      addListener.mockRestore();
    }
  });
});
