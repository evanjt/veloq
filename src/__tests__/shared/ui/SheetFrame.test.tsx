/**
 * Scenario: an Android sheet that rests at two stops is raised or lowered without a drag.
 *
 * Expected behaviour: its handle is one adjustable element whose value is the stop it rests at.
 * A press asks for the other stop, increment and decrement ask for a stop and stop at either end,
 * and a sheet on iOS or one sized to its content has no such element.
 */

import { Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { SheetFrame } from '@/shared/ui/SheetFrame';

const mockSetOptions = jest.fn();
let mockListener: ((event: { data?: { index: number; stable: boolean } }) => void) | undefined;

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  useWindowInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useNavigation: () => ({
    setOptions: mockSetOptions,
    addListener: (_name: string, listener: typeof mockListener) => {
      mockListener = listener;
      return () => {
        mockListener = undefined;
      };
    },
  }),
}));

const realOS = Platform.OS;
afterEach(() => {
  Platform.OS = realOS;
  mockSetOptions.mockClear();
});

function requested(call: number): { index: number; sequence: number } {
  const value = mockSetOptions.mock.calls[call][0].unstable_nativeProps.sheetStopRequest as number;
  return { index: value & 7, sequence: value >> 3 };
}

async function renderSheet(name: string) {
  await render(<SheetFrame name={name}>{null}</SheetFrame>);
}

describe('SheetFrame handle', () => {
  beforeEach(() => {
    Platform.OS = 'android';
  });

  it('is adjustable and reads the stop the sheet rests at', async () => {
    await renderSheet('sheets/insight');
    const handle = screen.getByRole('adjustable');
    expect(handle.props.accessibilityValue).toEqual({ text: 'maps.sheetStop.half' });
    expect(handle.props.accessibilityLabel).toBe('common.sheetSize');
  });

  it('asks for the other stop on a press, and back after the sheet settles', async () => {
    await renderSheet('sheets/insight');
    await fireEvent.press(screen.getByTestId('sheet-handle'));
    expect(requested(0).index).toBe(1);

    act(() => mockListener?.({ data: { index: 1, stable: true } }));
    expect(screen.getByRole('adjustable').props.accessibilityValue).toEqual({
      text: 'maps.sheetStop.full',
    });
    await fireEvent.press(screen.getByTestId('sheet-handle'));
    expect(requested(1)).toEqual({ index: 0, sequence: 2 });
  });

  it('asks for nothing past either end', async () => {
    await renderSheet('sheets/insight');
    const handle = screen.getByTestId('sheet-handle');
    await fireEvent(handle, 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
    expect(mockSetOptions).not.toHaveBeenCalled();

    act(() => mockListener?.({ data: { index: 1, stable: true } }));
    await fireEvent(handle, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(mockSetOptions).not.toHaveBeenCalled();
    await fireEvent(handle, 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
    expect(requested(0).index).toBe(0);
  });

  it('is absent on iOS and on a sheet sized to its content', async () => {
    await renderSheet('sheets/rename');
    expect(screen.queryByRole('adjustable')).toBeNull();
    Platform.OS = 'ios';
    await renderSheet('sheets/insight');
    expect(screen.queryByRole('adjustable')).toBeNull();
  });
});
