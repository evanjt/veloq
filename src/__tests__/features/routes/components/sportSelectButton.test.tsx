/**
 * Scenario: a section or route taken in several sports, and one taken in a single sport.
 *
 * Expected behaviour: several sports draw one dropdown labelled with the sport on
 * screen alone, whose menu lists every offered sport with its count in the order given.
 * A route's menu counts its activities, a section's its traversals. Choosing one hands it to
 * the caller. A single sport with no All entry draws nothing, since the Peek and the page title already say it.
 */
import { Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';

import { SportSelectButton } from '@/features/routes/components/SportSelectButton';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, arg?: { count: number }) => {
      const noun: Record<string, string> = {
        'sections.traversalsCount': 'traversals',
        'maps.activitiesCount': 'activities',
      };
      return noun[key] && arg ? `${arg.count} ${noun[key]}` : key;
    },
  }),
}));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  performAndroidHapticsAsync: jest.fn(() => Promise.resolve()),
}));

const THREE = [
  { type: 'Ride', count: 6 },
  { type: 'Run', count: 3 },
  { type: 'Hike', count: 2 },
];

beforeEach(() => {
  jest.useFakeTimers();
  jest.replaceProperty(Platform, 'OS', 'android');
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('SportSelectButton', () => {
  it('hands the chosen sport to the caller', async () => {
    const onSelect = jest.fn();
    await render(
      <PaperProvider>
        <SportSelectButton options={THREE} selectedType="Ride" onSelect={onSelect} />
      </PaperProvider>
    );

    await act(async () => {
      await fireEvent.press(screen.getByTestId('section-sport'));
    });
    const rows = await screen.findAllByRole('menuitem');
    await act(async () => {
      await fireEvent.press(rows[2]!);
    });

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('Hike');
  });
});
