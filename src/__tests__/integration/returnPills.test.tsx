/**
 * Scenario: the recording and tour return pills and the terrain notice each drew a pill of their
 * own, with their own radius, shadow, dot and buttons.
 *
 * Expected behaviour: all three draw the one floating pill. The recording pill is its action
 * variant, a button with the record dot at 10 in the record role and the live elapsed time in
 * tabular figures. The tour pill presses back to the tour and closes it through an accessible action or a
 * long press. The terrain notice is a status pill that passes touches through and still clears
 * itself.
 */

import { fireEvent, render } from '@testing-library/react-native';

import { RecordingReturnPill } from '@/features/recording/components/RecordingReturnPill';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { TourReturnPill } from '@/features/settings/components/whatsNew/TourReturnPill';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { useAuthStore } from '@/shared/app/AuthStore';

let mockIsDark = false;
let mockPathname = '/';

jest.mock('@/features/recording/lib/recordingOwner', () =>
  require('@/__tests__/__shared__/recordingOwnerStandIn').recordingOwnerStandIn()
);

jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: mockIsDark }),
}));
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  usePathname: () => mockPathname,
}));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

afterEach(() => {
  mockIsDark = false;
  mockPathname = '/';
});

describe('the recording return pill', () => {
  beforeEach(() => {
    useRecordingStore.getState().reset();
    useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true });
    useRecordingStore.getState().startRecording('Ride', 'gps');
  });

  /**
   * Scenario: the live screen pushes the field picker, a sheet route, so the
   * pathname is the sheet's while the ride is still the screen under it.
   *
   * Expected behaviour: no pill offers a way back to the screen on display,
   * and one shows once a sheet covers any other screen.
   */
  it('stays hidden under a sheet opened over the recording screen', async () => {
    mockPathname = '/recording/Ride';
    const view = await render(<RecordingReturnPill />);
    expect(view.queryByTestId('recording-return-pill')).toBeNull();

    mockPathname = '/sheets/field-picker';
    await view.rerender(<RecordingReturnPill />);
    expect(view.queryByTestId('recording-return-pill')).toBeNull();

    mockPathname = '/map';
    await view.rerender(<RecordingReturnPill />);
    mockPathname = '/sheets/section-chooser';
    await view.rerender(<RecordingReturnPill />);
    expect(view.getByTestId('recording-return-pill')).toBeTruthy();
  });
});

describe('the tour return pill', () => {
  const resumeTour = jest.fn();
  const dismissTour = jest.fn();

  beforeEach(() => {
    resumeTour.mockClear();
    dismissTour.mockClear();
    useWhatsNewStore.setState({
      tourState: { exploring: true, tip: null } as never,
      resumeTour,
      dismissTour,
    });
  });

  it('presses back to the tour', async () => {
    const view = await render(<TourReturnPill />);
    const pill = view.getByTestId('tour-return-pill');

    expect(pill.props.accessibilityRole).toBe('button');
    expect(pill.props.accessibilityLabel).toBe('whatsNew.backToTour');
    await fireEvent.press(pill);
    expect(resumeTour).toHaveBeenCalledTimes(1);
    expect(dismissTour).not.toHaveBeenCalled();
  });

  it('closes the tour through an accessible action', async () => {
    const view = await render(<TourReturnPill />);
    const pill = view.getByTestId('tour-return-pill');

    expect(pill.props.accessibilityActions).toEqual([
      { name: 'longpress', label: 'whatsNew.closeTour' },
    ]);
    await fireEvent(pill, 'accessibilityAction', { nativeEvent: { actionName: 'longpress' } });
    expect(dismissTour).toHaveBeenCalledTimes(1);
    expect(resumeTour).not.toHaveBeenCalled();
  });
});
