/**
 * Scenario: the route grouping preview's key sits over a map that the expanded sheet and the
 * area chips leave shallow.
 * Expected behaviour: the key spans the map's width and lays its rows out in wrapping lines, so
 * it takes no more height than it needs and no row sits under the chips. Jest cannot measure
 * the layout; the device capture is the proof, and this test pins the layout the capture checks.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { render, within } from '@testing-library/react-native';
import { GroupingPreviewMap } from '@/features/routes/components/preview/GroupingPreviewMap';
import { spacing } from '@/theme';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());

jest.mock('@/features/maps', () => {
  const ReactActual = jest.requireActual<typeof React>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    ...jest.requireActual('@/features/maps'),
    MapSurface: ReactActual.forwardRef((_props: unknown, _ref: React.Ref<unknown>) => (
      <View testID="map-surface" />
    )),
  };
});

jest.mock('@/shared/app/useTheme', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());

const AARE_TOWN = { lat: 46.948, lng: 7.447 };

const LEGEND_KINDS = ['largest', 'merging', 'other', 'dropped', 'area'] as const;

describe('GroupingPreviewMap key', () => {
  it('spans the map width and wraps its rows in one row container', async () => {
    const tree = await render(
      <GroupingPreviewMap routes={[]} centre={AARE_TOWN} painted={[]} mapStyle="light" />
    );

    const key = StyleSheet.flatten(tree.getByTestId('grouping-preview-key').props.style);
    expect(key.left).toBe(spacing.sm);
    expect(key.right).toBe(spacing.sm);

    const rows = tree.getByTestId('grouping-preview-key-rows');
    expect(StyleSheet.flatten(rows.props.style)).toEqual(
      expect.objectContaining({ flexDirection: 'row', flexWrap: 'wrap' })
    );
    for (const kind of LEGEND_KINDS) {
      expect(within(rows).getByTestId(`grouping-legend-${kind}`)).toBeTruthy();
    }
  });
});
