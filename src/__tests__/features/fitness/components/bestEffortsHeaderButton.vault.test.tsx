import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import { BestEffortsHeaderButton } from '@/features/fitness/components/BestEffortsHeaderButton';

it('opens Best Efforts from the Fitness header on the range Fitness shows', async () => {
  const push = jest.spyOn(router, 'push').mockImplementation(jest.fn());

  await render(<BestEffortsHeaderButton period="1y" />);
  await fireEvent.press(screen.getByTestId('fitness-best-efforts-button'));

  expect(push).toHaveBeenCalledWith('/best-efforts?period=1y');
  expect(screen.getByLabelText('bestEffortsScreen.title')).toBeTruthy();
});

it('carries the new-best label and the shine when a best effort is new', async () => {
  await render(<BestEffortsHeaderButton period="1y" isNew />);

  expect(screen.getByLabelText('bestEffortsScreen.titleNew')).toBeTruthy();
  expect(screen.getByTestId('fitness-best-efforts-shine')).toBeTruthy();
});

it('carries neither the new-best label nor the shine when nothing is new', async () => {
  await render(<BestEffortsHeaderButton period="1y" isNew={false} />);

  expect(screen.queryByLabelText('bestEffortsScreen.titleNew')).toBeNull();
  expect(screen.queryByTestId('fitness-best-efforts-shine')).toBeNull();
});
