/**
 * Scenario: an Android sheet whose body scrolls passes its Cancel and Done row as `footer`. The
 * native sheet drew nothing after the scroll view, so the row never appeared.
 *
 * Expected behaviour: on Android the footer is inside the scroll view's content, where the sheet
 * draws it. On iOS it stays a sibling below the scroll view.
 */

import React from 'react';
import { Text } from 'react-native';

function loadFor(os: 'ios' | 'android') {
  jest.resetModules();
  const rn: typeof import('react-native') = require('react-native');
  rn.Platform.OS = os;
  const rtl: typeof import('@testing-library/react-native') = require('@testing-library/react-native/pure');
  const { SheetScrollView } =
    require('@/shared/ui/SheetScrollView') as typeof import('@/shared/ui/SheetScrollView');
  rtl.render(
    <SheetScrollView footer={<Text testID="footer">Done</Text>}>
      <Text>body</Text>
    </SheetScrollView>
  );
  const footer = rtl.screen.getByTestId('footer');
  let node = footer.parent;
  let insideScroll = false;
  while (node) {
    if (node.type === (rn.ScrollView as unknown) || String(node.type) === 'RCTScrollView') {
      insideScroll = true;
    }
    node = node.parent;
  }
  rtl.cleanup();
  return insideScroll;
}

describe('SheetScrollView footer', () => {
  it('draws the footer inside the scroll content on Android', () => {
    expect(loadFor('android')).toBe(true);
  });

  it('keeps the footer below the scroll view on iOS', () => {
    expect(loadFor('ios')).toBe(false);
  });
});
