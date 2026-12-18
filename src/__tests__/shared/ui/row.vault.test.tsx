import React from 'react';
import { Platform, StyleSheet, Text } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';

import { IconButton } from '@/shared/ui';
import { Row } from '@/shared/ui/Row';
import { NavRow } from '@/shared/ui/NavRow';
import { ExternalLinkRow } from '@/shared/ui/ExternalLinkRow';
import { Icon } from '@/shared/ui/Icon';
import { colors, iconSize, layout, slopToMinTapTarget } from '@/theme';

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
}));

describe('Row', () => {
  afterEach(() => jest.restoreAllMocks());

  it('prints its value after its name and before its accessory', async () => {
    const tree = await render(
      <Row testID="row" value="12 MB" valueTestID="row-value" accessory={<Text>Reset</Text>}>
        <Text>Stored</Text>
      </Row>
    );

    const texts = tree.getByTestId('row').findAll((node) => String(node.type) === 'Text');
    expect(texts.map((node) => node.props.children)).toEqual(['Stored', '12 MB', 'Reset']);
    expect(tree.getByTestId('row-value')).toHaveTextContent('12 MB');
  });

  it('makes a navigating row a full-height button with a chevron', async () => {
    const onPress = jest.fn();
    const { getByRole, getByTestId } = await render(
      <Row behaviour="navigate" onPress={onPress} accessibilityLabel="Open details" testID="row">
        <Text>Details</Text>
      </Row>
    );

    const row = getByRole('button', { name: 'Open details' });
    expect(StyleSheet.flatten(row.props.style) as object).toMatchObject({
      minHeight: layout.minTapTarget,
    });
    expect(getByTestId('row-chevron', { includeHiddenElements: true })).toBeTruthy();
    await fireEvent.press(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('draws a row at the height its content gives it and lifts the target by slop', async () => {
    const { getByRole } = await render(
      <Row behaviour="navigate" onPress={jest.fn()} accessibilityLabel="Open" drawnHeight={22}>
        <Text>Details</Text>
      </Row>
    );

    const row = getByRole('button', { name: 'Open' });
    expect(StyleSheet.flatten(row.props.style) as object).toMatchObject({ minHeight: 22 });
    expect(row.props.hitSlop).toEqual(slopToMinTapTarget(22));
  });

  it('keeps a trailing accessory a separate control beside a pressable row', async () => {
    const onPress = jest.fn();
    const onAccessory = jest.fn();
    const { getByRole } = await render(
      <Row
        behaviour="navigate"
        onPress={onPress}
        accessibilityLabel="Open details"
        accessory={
          <IconButton accessibilityLabel="About details" onPress={onAccessory}>
            <Text>i</Text>
          </IconButton>
        }
      >
        <Text>Details</Text>
      </Row>
    );

    const row = getByRole('button', { name: 'Open details' });
    const accessory = getByRole('button', { name: 'About details' });
    expect(within(row).queryByRole('button', { name: 'About details' })).toBeNull();

    await fireEvent.press(accessory);
    expect(onAccessory).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
    await fireEvent.press(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('draws no chevron on a row that acts where it stands', async () => {
    const onPress = jest.fn();
    const { getByRole, queryByTestId } = await render(
      <Row behaviour="act" onPress={onPress} accessibilityLabel="Empty the bin" testID="row">
        <Text>Empty the bin</Text>
      </Row>
    );

    const row = getByRole('button', { name: 'Empty the bin' });
    expect(StyleSheet.flatten(row.props.style) as object).toMatchObject({
      minHeight: layout.minTapTarget,
    });
    expect(queryByTestId('row-chevron', { includeHiddenElements: true })).toBeNull();
    await fireEvent.press(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('draws a radio and no chevron on a row that chooses among its siblings', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const onPress = jest.fn();
    const { getByRole, getByTestId, queryByTestId } = await render(
      <Row behaviour="select" selected onPress={onPress} accessibilityLabel="Road" testID="row">
        <Text>Road</Text>
      </Row>
    );

    const row = getByRole('radio', { name: 'Road' });
    expect(row.props.accessibilityState).toMatchObject({ selected: true });
    expect(StyleSheet.flatten(row.props.style) as object).toMatchObject({
      minHeight: layout.minTapTarget,
    });
    expect(getByTestId('row-radio-dot')).toBeTruthy();
    expect(queryByTestId('row-chevron', { includeHiddenElements: true })).toBeNull();
    await fireEvent.press(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('draws an empty radio on a select row that is not chosen', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const { getByRole, getByTestId, queryByTestId } = await render(
      <Row behaviour="select" selected={false} onPress={() => {}} accessibilityLabel="Gravel">
        <Text>Gravel</Text>
      </Row>
    );

    expect(getByRole('radio', { name: 'Gravel' }).props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(queryByTestId('row-radio-dot')).toBeNull();
    expect(getByTestId('row-radio')).toBeTruthy();
  });

  it('renders an inline-control row without a button role or chevron', async () => {
    const { queryByRole, queryByTestId, getByTestId } = await render(
      <Row testID="row">
        <Text>Sync</Text>
      </Row>
    );

    expect(queryByRole('button')).toBeNull();
    expect(queryByTestId('row-chevron', { includeHiddenElements: true })).toBeNull();
    const style = StyleSheet.flatten(getByTestId('row').props.style) as Record<string, unknown>;
    expect(style.borderWidth).toBeUndefined();
    expect(style.borderTopWidth).toBeUndefined();
    expect(style.borderBottomWidth).toBeUndefined();
  });
});

describe('NavRow', () => {
  it('uses the shared row frame and one chevron', async () => {
    const { getByTestId, getAllByTestId } = await render(
      <NavRow icon="cog" title="Settings" onPress={() => {}} testID="settings-row" />
    );
    expect(StyleSheet.flatten(getByTestId('settings-row').props.style) as object).toMatchObject({
      minHeight: layout.minTapTarget,
    });
    expect(getAllByTestId('row-chevron', { includeHiddenElements: true })).toHaveLength(1);
  });
});

describe('Row select', () => {
  afterEach(() => jest.restoreAllMocks());

  it('draws a check on the chosen row only and announces it as selected', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const { getByTestId, queryByTestId } = await render(
      <>
        <Row behaviour="select" selected onPress={jest.fn()} accessibilityLabel="Kennel" testID="a">
          <Text>Kennel</Text>
        </Row>
        <Row
          behaviour="select"
          selected={false}
          onPress={jest.fn()}
          accessibilityLabel="Paddock"
          testID="b"
        >
          <Text>Paddock</Text>
        </Row>
      </>
    );

    expect(getByTestId('a').props.accessibilityState).toMatchObject({ selected: true });
    expect(getByTestId('b').props.accessibilityState).toMatchObject({ selected: false });
    expect(
      within(getByTestId('a')).getByTestId('row-selected', { includeHiddenElements: true })
    ).toBeTruthy();
    expect(
      within(getByTestId('b')).queryByTestId('row-selected', { includeHiddenElements: true })
    ).toBeNull();
    expect(queryByTestId('row-chevron', { includeHiddenElements: true })).toBeNull();
  });
});

describe('Row select marker by platform', () => {
  afterEach(() => jest.restoreAllMocks());

  it('marks the chosen row on Android with the radio dot only, and no tint', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const { getByRole, getByTestId, queryByTestId } = await render(
      <Row behaviour="select" selected onPress={jest.fn()} accessibilityLabel="Road" testID="row">
        <Text>Road</Text>
      </Row>
    );

    expect(getByRole('radio', { name: 'Road' }).props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(getByTestId('row-radio-dot')).toBeTruthy();
    expect(queryByTestId('row-selected', { includeHiddenElements: true })).toBeNull();
    expect(StyleSheet.flatten(getByTestId('row').props.style).backgroundColor).toBeUndefined();
  });

  it('marks the chosen row on iOS with the trailing check only, and no tint', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const { getByRole, getByTestId, queryByTestId } = await render(
      <Row behaviour="select" selected onPress={jest.fn()} accessibilityLabel="Road" testID="row">
        <Text>Road</Text>
      </Row>
    );

    expect(getByRole('radio', { name: 'Road' }).props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(getByTestId('row-selected', { includeHiddenElements: true })).toBeTruthy();
    expect(queryByTestId('row-radio')).toBeNull();
    expect(StyleSheet.flatten(getByTestId('row').props.style).backgroundColor).toBeUndefined();
  });

  it('draws no marker on an unchosen row on iOS', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const { getByRole, queryByTestId } = await render(
      <Row behaviour="select" selected={false} onPress={jest.fn()} accessibilityLabel="Gravel">
        <Text>Gravel</Text>
      </Row>
    );

    expect(getByRole('radio', { name: 'Gravel' }).props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(queryByTestId('row-selected', { includeHiddenElements: true })).toBeNull();
    expect(queryByTestId('row-radio', { includeHiddenElements: true })).toBeNull();
  });
});

describe('row glyphs', () => {
  function leadingGlyph(tree: Awaited<ReturnType<typeof render>>, testID: string) {
    return tree.getByTestId(testID).findAll((node) => node.type === Icon)[0];
  }

  it('draws the leading glyph of a NavRow and an ExternalLinkRow at one size', async () => {
    const tree = await render(
      <>
        <NavRow icon="cog" title="Settings" onPress={() => {}} testID="nav" />
        <ExternalLinkRow url="https://example.org" label="Example" icon="web" testID="external" />
      </>
    );

    expect(leadingGlyph(tree, 'nav').props.size).toBe(iconSize.md);
    expect(leadingGlyph(tree, 'external').props.size).toBe(iconSize.md);
  });

  it('draws a navigate glyph in the secondary ink and an external glyph in the link ink', async () => {
    const tree = await render(
      <>
        <NavRow icon="cog" title="Settings" onPress={() => {}} testID="nav" />
        <NavRow icon="alert" title="Sync" onPress={() => {}} tone="warning" testID="warn" />
        <ExternalLinkRow url="https://example.org" label="Example" icon="web" testID="external" />
      </>
    );

    expect(leadingGlyph(tree, 'nav').props.color).toBe(colors.textSecondary);
    expect(leadingGlyph(tree, 'warn').props.color).toBe(colors.warningText);
    expect(leadingGlyph(tree, 'external').props.color).toBe(colors.actionLink);
  });

  it('hands a pressable row its custom accessibility actions and runs one by name', async () => {
    const run = jest.fn();
    const { getByTestId } = await render(
      <Row
        behaviour="navigate"
        onPress={() => {}}
        accessibilityLabel="Open"
        testID="row"
        actions={[{ name: 'exclude', label: 'Exclude', run }]}
      >
        <Text>Details</Text>
      </Row>
    );

    const row = getByTestId('row');
    expect(row.props.accessibilityActions).toEqual([{ name: 'exclude', label: 'Exclude' }]);
    row.props.onAccessibilityAction({ nativeEvent: { actionName: 'exclude' } });
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('Row action at large text', () => {
  const mockFontScale = { value: 1 };

  beforeEach(() => {
    jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockImplementation(() => ({
        width: 360,
        height: 800,
        scale: 3,
        fontScale: mockFontScale.value,
      }));
  });
  afterEach(() => jest.restoreAllMocks());

  function direction(node: { props: { style?: unknown } } | null): string {
    return (
      (StyleSheet.flatten(node?.props.style as object) as { flexDirection?: string })
        ?.flexDirection ?? 'column'
    );
  }

  function hostParent(node: { parent: unknown }) {
    let parent = node.parent as {
      type: unknown;
      parent: unknown;
      props: { style?: unknown };
    } | null;
    while (parent && typeof parent.type !== 'string') {
      parent = parent.parent as typeof parent;
    }
    return parent;
  }

  it('sits beside the text at the default size', async () => {
    mockFontScale.value = 1;
    const { getByTestId, getByText } = await render(
      <Row action={<Text testID="act">Save</Text>}>
        <Text>Status</Text>
      </Row>
    );
    expect(hostParent(getByTestId('act'))).toBe(hostParent(getByText('Status')));
  });

  it('stacks below the text past the dense cap, so the text keeps the row width', async () => {
    mockFontScale.value = 2;
    const { getByTestId, getByText } = await render(
      <Row testID="row" action={<Text testID="act">Save</Text>}>
        <Text>Status</Text>
      </Row>
    );
    const action = hostParent(getByTestId('act'));
    const text = hostParent(getByText('Status'));
    expect(action).not.toBe(text);
    expect(hostParent(action as never)).toBe(hostParent(text as never));
    expect(direction(hostParent(action as never))).toBe('column');
  });
});
