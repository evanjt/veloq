/**
 * Scenario: the athlete opens a ride intervals.icu holds back from apps, with a
 * Garmin account shown and no key connected, while a screen reader is on.
 *
 * Expected behaviour: the explanation is drawn at once, with no tap to open it. Connect Garmin is a
 * control a screen reader reaches on its own, not one inside a press over the whole notice. A ride
 * from another source carries the plain explanation and no control.
 */

import { configure, fireEvent, render, screen } from '@testing-library/react-native';
import { FfiStubVerdict } from 'veloqrs';

import { ActivityHeldBackNotice } from '@/features/activity/components/ActivityHeldBack';
import { accessibleAncestors } from '@/__tests__/__shared__/accessibleAncestors';
import { openGarminConnector } from '@/features/settings/light';

configure({ defaultIncludeHiddenElements: true });

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));
jest.mock('@/shared/native/syncRefresh', () => ({ requestSyncRefresh: jest.fn() }));
jest.mock('@/shared/native/garminSwap', () => ({
  garminSwapState: jest.fn(),
  garminSwapReplace: jest.fn(),
  garminSwapUndo: jest.fn(),
}));
jest.mock('@/shared/ui/dialog', () => ({ confirmAction: jest.fn() }));
jest.mock('@/features/recording', () => ({
  useWriteAccessMissing: () => false,
  usePermissionUpgrade: jest.fn(),
}));
jest.mock('@/features/settings/light', () => ({
  useExperimental: () => false,
  useGarminAccountShown: () => true,
  openGarminConnector: jest.fn(),
}));

const draw = (stub: FfiStubVerdict) =>
  render(<ActivityHeldBackNotice activityId="a1" stub={stub} />);

beforeEach(() => {
  jest.clearAllMocks();
});

it('draws the explanation at once, with no tap to open it', () => {
  draw(FfiStubVerdict.NoKey);

  expect(screen.getByText('activity.heldBack.detailGarmin')).toBeTruthy();
});

it('leaves Connect Garmin a control of its own, and it connects', () => {
  draw(FfiStubVerdict.NoKey);

  const connect = screen.getByTestId('activity-a1-held-back-connect-garmin');
  expect(accessibleAncestors(connect).map((node) => node.props.testID)).toEqual([]);

  fireEvent.press(connect);
  expect(openGarminConnector).toHaveBeenCalledTimes(1);
});

it('draws the plain explanation for another source, and no control', () => {
  draw(FfiStubVerdict.OtherSource);

  expect(screen.getByText('activity.heldBack.detail')).toBeTruthy();
  expect(screen.queryByTestId('activity-a1-held-back-connect-garmin')).toBeNull();
});
