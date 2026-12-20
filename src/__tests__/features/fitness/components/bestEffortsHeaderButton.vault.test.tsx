import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import { BestEffortsHeaderButton } from '@/features/fitness/components/BestEffortsHeaderButton';
import { controlHeight } from '@/theme';

it('opens Best Efforts from the Fitness header on the range Fitness shows', async () => {
  const push = jest.spyOn(router, 'push').mockImplementation(jest.fn());

  await render(<BestEffortsHeaderButton period="1y" />);
  await fireEvent.press(screen.getByTestId('fitness-best-efforts-button'));

  expect(push).toHaveBeenCalledWith('/best-efforts?period=1y');
  expect(screen.getByLabelText('bestEffortsScreen.title')).toBeTruthy();
});

let mockReduceMotion = false;
jest.mock('@/shared/ui/reduceMotion', () => ({
  ...jest.requireActual('@/shared/ui/reduceMotion'),
  useReduceMotion: () => mockReduceMotion,
  isReduceMotionOn: () => mockReduceMotion,
}));

beforeEach(() => {
  mockReduceMotion = false;
});

async function renderNew(
  props: Partial<React.ComponentProps<typeof BestEffortsHeaderButton>> = {}
) {
  await render(<BestEffortsHeaderButton period="1y" isNew {...props} />);
}

const glyph = () =>
  screen.queryByTestId('fitness-best-efforts-trophy-glyph', { includeHiddenElements: true });

async function measureCanvas() {
  await fireEvent(screen.getByTestId('fitness-best-efforts-trophy-canvas'), 'layout', {
    nativeEvent: { layout: { width: 24, height: 24 } },
  });
}

it('draws the gold trophy on its own, with no shine ground, and says it is new', async () => {
  await renderNew();
  await measureCanvas();

  expect(screen.getByLabelText('bestEffortsScreen.titleNew')).toBeTruthy();
  expect(screen.getByTestId('fitness-best-efforts-trophy-canvas')).toBeTruthy();
  // The metal, the band across it and the stars at the rim.
  expect(screen.getAllByTestId('skia-path').length).toBeGreaterThan(2);
  expect(screen.queryByTestId('fitness-best-efforts-shine')).toBeNull();
});

it('shows the plain gold glyph until the canvas has measured', async () => {
  await renderNew();
  expect(glyph()).toBeTruthy();
  expect(screen.getAllByTestId('skia-path')).toHaveLength(1);

  await measureCanvas();
  expect(glyph()).toBeNull();
});

it('draws the still gold with no sweep or sparkle under reduce motion', async () => {
  mockReduceMotion = true;
  await renderNew();
  await measureCanvas();

  expect(screen.getByTestId('fitness-best-efforts-trophy-canvas')).toBeTruthy();
  expect(screen.getAllByTestId('skia-path')).toHaveLength(1);
});

it('draws the outline trophy and no gold when nothing is new', async () => {
  await render(<BestEffortsHeaderButton period="1y" isNew={false} />);

  expect(screen.queryByLabelText('bestEffortsScreen.titleNew')).toBeNull();
  expect(screen.queryByTestId('fitness-best-efforts-trophy-canvas')).toBeNull();
  expect(glyph()).toBeNull();
});

it('draws the full-size square on the Fitness header and the compact square when compact', async () => {
  await render(<BestEffortsHeaderButton period="1y" />);
  expect(screen.getByTestId('fitness-best-efforts-button')).toHaveStyle({
    minWidth: controlHeight.button,
    minHeight: controlHeight.button,
  });
});

it('draws the compact button square around the compact gold trophy when compact and new', async () => {
  await render(
    <BestEffortsHeaderButton period="1y" isNew compact testID="card-best-efforts-button" />
  );
  expect(screen.getByTestId('card-best-efforts-button')).toHaveStyle({
    minWidth: controlHeight.buttonSm,
    minHeight: controlHeight.buttonSm,
  });
  expect(screen.getByTestId('card-best-efforts-trophy-canvas')).toBeTruthy();
});
