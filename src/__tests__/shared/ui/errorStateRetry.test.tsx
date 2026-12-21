/**
 * A failed read names its cause and offers a recovery in place, through one
 * shared state with one retry label and one button.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { Button } from '@/shared/ui/Button';
import { ComponentErrorBoundary } from '@/shared/ui/ComponentErrorBoundary';

jest.mock('@/shared/ui/Button', () => {
  const actual = jest.requireActual('@/shared/ui/Button');
  return { ...actual, Button: jest.fn(actual.Button) };
});
jest.mock('@/shared/debug/crashLog', () => ({
  ...jest.requireActual('@/shared/debug/crashLog'),
  recordCrash: jest.fn(),
}));
jest.mock('@/shared/app', () => {
  const { colors } = jest.requireActual('@/theme');
  return { useTheme: () => ({ isDark: false, colors }) };
});
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

const mockButton = Button as jest.MockedFunction<typeof Button>;

function Boom(): React.ReactElement {
  throw new Error('the chart could not draw');
}

let consoleError: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => consoleError.mockRestore());

function lastButtonProps() {
  return mockButton.mock.calls.at(-1)?.[0];
}

describe('ComponentErrorBoundary as a chart boundary', () => {
  it('holds the fallback at its fixed height, names the chart, and the retry draws it again', async () => {
    let fail = true;
    function Chart(): React.ReactElement {
      if (fail) return <Boom />;
      const { Text } = require('react-native');
      return <Text>drawn</Text>;
    }
    await render(
      <ComponentErrorBoundary part="chart" height={180} debugName="Power curve">
        <Chart />
      </ComponentErrorBoundary>
    );

    expect(screen.getByText('errorState.unableToDisplayChart')).toBeTruthy();
    expect(screen.getByTestId('component-error-fallback')).toHaveStyle({ height: 180 });
    expect(lastButtonProps()).toEqual(
      expect.objectContaining({ label: 'common.retry', variant: 'secondary', size: 'sm' })
    );

    fail = false;
    await fireEvent.press(screen.getByText('common.retry'));
    expect(screen.getByText('drawn')).toBeTruthy();
  });
});
