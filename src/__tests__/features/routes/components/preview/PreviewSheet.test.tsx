import { Text } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { PreviewSheet } from '@/features/routes/components/preview/PreviewSheet';
import { SheetDragRegion } from '@/shared/ui/SheetDragRegion';
import { inScreenSheetSettleHeight } from '@/shared/ui/inScreenSheetDrag';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

describe('inScreenSheetSettleHeight', () => {
  it('settles at the far stop on a long slow drag and a short fast flick', () => {
    expect(inScreenSheetSettleHeight(false, -30, 0, 100, 400)).toBe(400);
    expect(inScreenSheetSettleHeight(false, -10, -600, 100, 400)).toBe(400);
    expect(inScreenSheetSettleHeight(true, 10, 600, 100, 400)).toBe(100);
  });

  it('returns to the start on a short slow drag', () => {
    expect(inScreenSheetSettleHeight(false, -10, -100, 100, 400)).toBe(100);
    expect(inScreenSheetSettleHeight(true, 10, 100, 100, 400)).toBe(400);
  });
});

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderSheet() {
  const tree = await render(
    <PreviewSheet summary={<Text>diff</Text>} bottomInset={0} testID="sheet">
      <SheetDragRegion testID="body-row-drag">
        <Text>presets</Text>
      </SheetDragRegion>
      <Text>sliders</Text>
    </PreviewSheet>
  );
  await fireEvent(tree.getByTestId('sheet-head'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 120 } },
  });
  return tree;
}

const expandedOf = (tree: Awaited<ReturnType<typeof renderSheet>>) =>
  tree.getByTestId('sheet-handle').props.accessibilityState.expanded;

/**
 * Scenario: a drag on the preview sheet's head, which is its handle and summary.
 * Expected behaviour: a short fast flick and a long slow drag both settle at the far stop,
 * and a short slow drag returns to where it started.
 */
describe('PreviewSheet drag', () => {
  it('opens on a short fast flick up', async () => {
    const tree = await renderSheet();
    fireGestureHandler(getByGestureTestId('sheet-head-drag'), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationY: -5 },
      { state: State.END, translationY: -10, velocityY: -600 },
    ]);
    await settle();
    expect(expandedOf(tree)).toBe(true);
  });

  it('stays closed on a short slow drag up', async () => {
    const tree = await renderSheet();
    fireGestureHandler(getByGestureTestId('sheet-head-drag'), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationY: -5 },
      { state: State.END, translationY: -10, velocityY: -100 },
    ]);
    await settle();
    expect(expandedOf(tree)).toBe(false);
  });

  it('opens on an upward drag from the head, handle and summary alike', async () => {
    const tree = await renderSheet();
    fireGestureHandler(getByGestureTestId('sheet-head-drag'), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationY: -40 },
      { state: State.END, translationY: -40, velocityY: 0 },
    ]);
    await settle();
    expect(expandedOf(tree)).toBe(true);
  });

  it('opens on an upward drag from a body row that holds no slider', async () => {
    const tree = await renderSheet();
    fireGestureHandler(getByGestureTestId('body-row-drag'), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationY: -40 },
      { state: State.END, translationY: -40, velocityY: 0 },
    ]);
    await settle();
    expect(expandedOf(tree)).toBe(true);
  });

  it('gives a row outside a drag region no drag', async () => {
    await renderSheet();
    expect(() => getByGestureTestId('slider-row-drag')).toThrow();
  });
});
