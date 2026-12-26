/**
 * Scenario: the feed opens scrolled down by a fixed search-section height that
 * assumes one chip line. The 2026-09-11 spacing sweep took the chip padding from
 * 14 to 16, the four chips stopped fitting 360 dp, and the row wrapped: Cycling,
 * Running and Swimming scrolled out of view and the feed opened showing Other
 * alone.
 *
 * Expected behaviour: the row is one glyph per family in equal cells. It never
 * scrolls or wraps, whatever the width, the translation or the font scale.
 */
import { ScrollView, StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { contrastRatio } from '@/__tests__/__shared__/contrast';
import { SportIconRow } from '@/shared/ui/SportIconRow';
import { FeedFilterChips } from '@/features/activity/components/FeedFilterChips';
import { FEED_GROUPS, type FeedGroup } from '@/features/activity/lib/feedActivityGroups';
import { colors, darkColors, sportFamilyColours } from '@/theme';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (_key: string, fallback: string) => fallback }),
}));

function renderChips() {
  return render(<FeedFilterChips selected={new Set()} onSelect={jest.fn()} />);
}

describe('feed filter chips', () => {
  it('draws every family in an equal cell with a spoken name and no scroller', async () => {
    const { UNSAFE_queryByType } = await renderChips();
    expect(UNSAFE_queryByType(ScrollView)).toBeNull();

    for (const group of FEED_GROUPS) {
      const cell = screen.getByTestId(`home-filter-${group.toLowerCase()}`);
      const style = StyleSheet.flatten(cell.props.style);
      expect(style.flexGrow).toBe(1);
      expect(style.flexBasis).toBe(0);
      expect(cell.props.accessibilityLabel).toBe(group);
      expect(screen.queryByTestId(`home-filter-${group.toLowerCase()}-count`)).toBeNull();
    }
  });

  it('lets two sport chips stay selected together', async () => {
    const selected = new Set<FeedGroup>(['Ride', 'Other']);
    const onSelect = jest.fn();
    await render(<FeedFilterChips selected={selected} onSelect={onSelect} />);
    expect(screen.getByTestId('home-filter-ride').props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId('home-filter-other').props.accessibilityState.selected).toBe(true);
    await fireEvent.press(screen.getByTestId('home-filter-run'));
    expect(onSelect).toHaveBeenCalledWith('Run');
  });
});

const rowCells = [
  { family: 'Ride', label: 'Cycling', count: 12, testID: 'cell-ride' },
  { family: 'Run', label: 'Running', testID: 'cell-run' },
  { family: 'Water', label: 'Water', count: 0, testID: 'cell-water' },
] as const;

describe('sport icon row', () => {
  it('draws every family in an equal cell with no scroller', async () => {
    const { UNSAFE_queryByType } = await render(
      <SportIconRow cells={rowCells} selected={new Set()} onToggle={jest.fn()} />
    );
    expect(UNSAFE_queryByType(ScrollView)).toBeNull();
    for (const { testID } of rowCells) {
      const style = StyleSheet.flatten(screen.getByTestId(testID).props.style);
      expect(style.flexGrow).toBe(1);
      expect(style.flexBasis).toBe(0);
    }
  });

  it('speaks the name, the chosen state and the count of each cell', async () => {
    await render(
      <SportIconRow cells={rowCells} selected={new Set(['Ride'])} onToggle={jest.fn()} />
    );
    const ride = screen.getByTestId('cell-ride');
    expect(ride.props.accessibilityLabel).toBe('Ride, 12');
    expect(ride.props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId('cell-run').props.accessibilityLabel).toBe('Run');
    expect(screen.getByTestId('cell-run').props.accessibilityState.selected).toBe(false);
    expect(screen.getByTestId('cell-water').props.accessibilityLabel).toBe('Water, 0');
    expect(screen.getByTestId('cell-ride-count')).toHaveTextContent('12');
    expect(screen.queryByTestId('cell-run-count')).toBeNull();
  });

  it('hands the family to the caller on a press', async () => {
    const onToggle = jest.fn();
    await render(<SportIconRow cells={rowCells} selected={new Set()} onToggle={onToggle} />);
    await fireEvent.press(screen.getByTestId('cell-run'));
    expect(onToggle).toHaveBeenCalledWith('Run');
  });

  it('draws every family and shade at 3:1 or more on the chip ground in both themes', () => {
    // A glyph with no label carries the meaning alone, so it needs the non-text 3:1.
    const failing = (['light', 'dark'] as const).flatMap((theme) => {
      const ground = (theme === 'dark' ? darkColors : colors).fillNeutral;
      return Object.entries(sportFamilyColours[theme]).flatMap(([family, shades]) =>
        shades.flatMap((ink, shade) => {
          const ratio = contrastRatio(ink, ground);
          return ratio < 3 ? [`${theme} ${family} shade ${shade} ${ink} ${ratio.toFixed(2)}`] : [];
        })
      );
    });
    expect(failing).toEqual([]);
  });
});

describe('single-choice sport icon row', () => {
  const cells = [
    { family: 'Cycling', label: 'filters.cycling', testID: 'fitness-sport-toggle-Cycling' },
    { family: 'Running', label: 'filters.running', testID: 'fitness-sport-toggle-Running' },
    { family: 'Swimming', label: 'filters.swimming', testID: 'fitness-sport-toggle-Swimming' },
  ];

  it('draws spoken cells with no label each and the chosen name once', async () => {
    await render(
      <SportIconRow cells={cells} selected={new Set(['Running'])} onToggle={jest.fn()} named />
    );
    expect(screen.getByTestId('fitness-sport-toggle-Cycling').props.accessibilityLabel).toBe(
      'Cycling'
    );
    expect(
      screen.getByTestId('fitness-sport-toggle-Running').props.accessibilityState.selected
    ).toBe(true);
    expect(screen.getAllByText('Running')).toHaveLength(1);
    expect(screen.queryByText('Cycling')).toBeNull();
    expect(screen.queryByText('Swimming')).toBeNull();
  });

  it('draws no name when none is chosen', async () => {
    await render(<SportIconRow cells={cells} selected={new Set()} onToggle={jest.fn()} named />);
    expect(screen.queryByText('Running')).toBeNull();
  });

  it('gives each cell half the gap as press area', async () => {
    await render(<SportIconRow cells={cells} selected={new Set()} onToggle={jest.fn()} named />);
    const slop = screen.getByTestId('fitness-sport-toggle-Cycling').props.hitSlop;
    expect(slop.left).toBeGreaterThan(0);
    expect(slop.right).toBe(slop.left);
  });
});
