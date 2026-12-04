/**
 * Scenario: a list of values draws one row whose activity is known and one
 * whose activity is not.
 *
 * Expected behaviour: only the row with an activity takes a press, which opens
 * that activity; the other is plain content, and a change against a reference
 * is drawn under the value as a chip.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { ValueRow } from '@/shared/ui/ValueRow';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

it('takes no press where no activity is linked', async () => {
  await render(
    <ValueRow testID="gully" label="Gully climb" value="12:40" valueColor="#000" isLast />
  );

  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByTestId('gully').props.onPress).toBeUndefined();
  expect(screen.getByText('12:40')).toBeTruthy();
});

it('opens the linked activity from the whole row', async () => {
  const push = jest.spyOn(require('expo-router').router, 'push').mockImplementation(() => {});
  await render(
    <ValueRow
      testID="gully"
      label="Gully climb"
      value="12:40"
      valueColor="#000"
      isLast
      activity={{ id: 'tidepool-ride', name: 'Tidepool ride', date: '4 Mar' }}
    />
  );

  await fireEvent.press(screen.getByRole('button'));
  expect(push).toHaveBeenCalledWith('/activity/tidepool-ride');
  push.mockRestore();
});

it('draws a change under the value as a chip', async () => {
  await render(
    <ValueRow
      testID="gully"
      label="Gully climb"
      value="12:40"
      valueColor="#000"
      isLast={false}
      change={{ text: '-0:18', trend: { direction: 'down', verdict: 'improved' } }}
    />
  );

  expect(screen.getByTestId('gully-change')).toBeTruthy();
  expect(screen.getByText('-0:18')).toBeTruthy();
});
