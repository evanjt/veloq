/**
 * Scenario: the athlete types part of a ride's name over the map.
 *
 * Expected behaviour: each match is one tap to choose, typing reports the
 * text, and the clear control empties the field.
 */

import { render, fireEvent, screen } from '@testing-library/react-native';
import { MapNameSearch } from '@/features/maps/components/MapNameSearch';
import { formatShortDateWithYear } from '@/shared/format/format';
import { initialiseI18n } from '@/i18n';
import type { ActivityBoundsItem } from '@/types';

let mockIsDark = false;
jest.mock('@/shared/app', () => {
  const { colors, darkColors } = jest.requireActual('@/theme');
  return {
    useTheme: () => ({ isDark: mockIsDark, colors: mockIsDark ? darkColors : colors }),
    useMetricSystem: () => true,
  };
});

beforeEach(() => {
  mockIsDark = false;
});

const ride = (id: string, name: string): ActivityBoundsItem => ({
  id,
  bounds: { minLat: 44.1, minLng: 5.2, maxLat: 44.2, maxLng: 5.3 },
  type: 'Ride',
  name,
  date: Date.UTC(2026, 3, 10, 8, 0, 0) / 1000,
  distance: 60_000,
  duration: 12_000,
});

describe('MapNameSearch', () => {
  it('reports typing and offers each match as a choice', async () => {
    const onChangeNeedle = jest.fn();
    const onChoose = jest.fn();
    await render(
      <MapNameSearch
        needle="vent"
        onChangeNeedle={onChangeNeedle}
        results={[ride('a1', 'Mont Ventoux'), ride('a2', 'Ventoux again')]}
        onChoose={onChoose}
      />
    );

    await fireEvent.changeText(screen.getByTestId('map-search-input'), 'ventoux');
    expect(onChangeNeedle).toHaveBeenCalledWith('ventoux');

    await fireEvent.press(screen.getByTestId('map-search-result-a2'));
    expect(onChoose).toHaveBeenCalledWith('a2');
    expect(
      screen.getAllByText(formatShortDateWithYear(new Date('2026-04-10T08:00:00Z')))
    ).toHaveLength(2);
  });

  it('shows no list without results and clears the field on request', async () => {
    const onChangeNeedle = jest.fn();
    await render(
      <MapNameSearch needle="x" onChangeNeedle={onChangeNeedle} results={[]} onChoose={jest.fn()} />
    );

    expect(screen.queryByTestId('map-search-results')).toBeNull();
    await fireEvent.press(screen.getByLabelText('common.clearSearch'));
    expect(onChangeNeedle).toHaveBeenCalledWith('');
  });

  it('dates each ride by the day the athlete rode it in any zone', async () => {
    await initialiseI18n('en-GB');
    const afternoon = {
      ...ride('p1', 'Afternoon ride'),
      date: Date.UTC(2026, 10, 5, 15) / 1000,
    };
    const dawn = {
      ...ride('p2', 'Dawn run'),
      date: Date.UTC(2026, 10, 5, 7) / 1000,
    };
    await render(
      <MapNameSearch
        needle="ride"
        onChangeNeedle={jest.fn()}
        results={[afternoon, dawn]}
        onChoose={jest.fn()}
      />
    );

    const day = formatShortDateWithYear(new Date(2026, 10, 5));
    expect(screen.getByTestId('map-search-result-p1').props.accessibilityLabel).toContain(day);
    expect(screen.getByTestId('map-search-result-p2').props.accessibilityLabel).toContain(day);
  });
});

describe('MapNameSearch rows', () => {
  const six = Array.from({ length: 6 }, (_, i) => ({
    ...ride(`m${i}`, `Harbour loop ${i}`),
    distance: 42_300 + i * 1_000,
  }));

  it('lists the matches with no count or filter line, which the sheet already shows', async () => {
    await initialiseI18n('en-GB');
    await render(
      <MapNameSearch
        needle="harbour"
        onChangeNeedle={jest.fn()}
        results={six.slice(0, 5)}
        onChoose={jest.fn()}
      />
    );

    expect(screen.getByTestId('map-search-result-m4')).toBeTruthy();
    expect(screen.queryByTestId('map-search-result-m5')).toBeNull();
    expect(screen.queryByTestId('map-search-count')).toBeNull();
    expect(screen.queryByText(/ of /)).toBeNull();
    expect(screen.queryByText(/filtered by/)).toBeNull();
  });
});
