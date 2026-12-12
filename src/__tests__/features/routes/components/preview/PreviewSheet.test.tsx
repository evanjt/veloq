import React from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { PreviewSheet } from '@/features/routes/components/preview/PreviewSheet';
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
 * Scenario: a drag on the preview sheet's handle.
 * Expected behaviour: a short fast flick and a long slow drag both settle at the far stop,
 * and a short slow drag returns to where it started.
 */
describe('PreviewSheet drag', () => {
  it('opens on a short fast flick up', async () => {
    const tree = await renderSheet();
    fireGestureHandler(getByGestureTestId('sheet-handle-drag'), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationY: -5 },
      { state: State.END, translationY: -10, velocityY: -600 },
    ]);
    await settle();
    expect(expandedOf(tree)).toBe(true);
  });

  it('stays closed on a short slow drag up', async () => {
    const tree = await renderSheet();
    fireGestureHandler(getByGestureTestId('sheet-handle-drag'), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationY: -5 },
      { state: State.END, translationY: -10, velocityY: -100 },
    ]);
    await settle();
    expect(expandedOf(tree)).toBe(false);
  });
});

function renderCollapsedSheet() {
  return render(
    <PreviewSheet summary={<Text testID="summary">diff</Text>} bottomInset={0} testID="sheet">
      <Text testID="controls">sliders</Text>
    </PreviewSheet>
  );
}

/**
 * Scenario: the sheet laid over the preview map.
 * Expected behaviour: collapsed it shows the summary and hides the controls without
 * unmounting them, so a slider keeps its value. The handle opens and closes it.
 */
vaultDescribe('PreviewSheet', () => {
  it('opens collapsed: the summary shows and the controls are hidden but mounted', async () => {
    const tree = await renderCollapsedSheet();

    expect(tree.getByTestId('summary')).toBeTruthy();
    expect(tree.queryByTestId('controls')).toBeNull();
    expect(tree.getByTestId('controls', { includeHiddenElements: true })).toBeTruthy();
    expect(tree.getByTestId('sheet-handle').props.accessibilityState).toMatchObject({
      expanded: false,
    });
  });

  it('shows the controls when the handle is pressed and hides them on a second press', async () => {
    const tree = await renderCollapsedSheet();

    await fireEvent.press(tree.getByTestId('sheet-handle'));
    expect(tree.getByTestId('controls')).toBeTruthy();
    expect(tree.getByTestId('summary')).toBeTruthy();

    await fireEvent.press(tree.getByTestId('sheet-handle'));
    expect(tree.queryByTestId('controls')).toBeNull();
  });
});

vaultDescribe('PreviewSheet opening state', () => {
  function renderOpen(props: { initiallyExpanded?: boolean; collapseWhen?: boolean }) {
    return render(
      <PreviewSheet
        summary={<Text testID="summary">diff</Text>}
        bottomInset={0}
        testID="sheet"
        {...props}
      >
        <Text testID="controls">sliders</Text>
      </PreviewSheet>
    );
  }

  it('shows the controls on the first render when it starts expanded', async () => {
    const tree = await renderOpen({ initiallyExpanded: true });
    expect(tree.getByTestId('controls')).toBeTruthy();
  });

  it('collapses once when collapseWhen turns true, and stays as the athlete leaves it', async () => {
    const tree = await renderOpen({ initiallyExpanded: true, collapseWhen: false });
    await tree.rerender(
      <PreviewSheet
        summary={<Text>diff</Text>}
        bottomInset={0}
        testID="sheet"
        initiallyExpanded
        collapseWhen
      >
        <Text testID="controls">sliders</Text>
      </PreviewSheet>
    );
    expect(tree.queryByTestId('controls')).toBeNull();

    await fireEvent.press(tree.getByTestId('sheet-handle'));
    expect(tree.getByTestId('controls')).toBeTruthy();
    await tree.rerender(
      <PreviewSheet
        summary={<Text>diff</Text>}
        bottomInset={0}
        testID="sheet"
        initiallyExpanded
        collapseWhen
      >
        <Text testID="controls">sliders</Text>
      </PreviewSheet>
    );
    expect(tree.getByTestId('controls')).toBeTruthy();
  });
});
