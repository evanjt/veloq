/**
 * Scenario: the athlete opens the Health Connect data-use text from the permission
 * intent, with nobody signed in.
 *
 * Expected behaviour: the text sits in a card with padding, and its paragraphs have
 * a gap between them, so the card's edge does not touch the words.
 */

import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import HealthDataScreen from '@/app/health-data';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useScreenSafeAreaEdges: () => [],
}));

it('pads the data-use card and spaces its paragraphs', () => {
  render(<HealthDataScreen />);

  const card = StyleSheet.flatten(screen.getByTestId('health-data-text-body').props.style);
  expect(card.padding).toBeGreaterThan(0);
  expect(card.gap).toBeGreaterThan(0);
});
