/**
 * Scenario: a shared component takes a sport in its glyph slot.
 *
 * Expected behaviour: a gravel ride draws its base glyph and its surface badge in the badge
 * mark, the menu row, the track row placeholder and the popup stat, as it does in `SportIcon`.
 */
import React from 'react';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { render } from '@testing-library/react-native';

import { Badge } from '@/shared/ui';
import { TrackRow } from '@/shared/ui/TrackRow';
import { MenuPopup } from '@/shared/ui/ContextMenu';
import { PaperProvider } from 'react-native-paper';

jest.mock('@/shared/app', () => ({
  useMetricSystem: () => true,
  useTheme: () => ({ isDark: false }),
}));

const names = (view: {
  UNSAFE_getAllByType: ReturnType<
    typeof import('@testing-library/react-native').render
  >['UNSAFE_getAllByType'];
}) => view.UNSAFE_getAllByType(MaterialCommunityIcons).map((i) => i.props.name);

it('draws the badge glyph in a Badge', async () => {
  const view = await render(
    <Badge tone="neutral" size="md" icon={{ sport: 'GravelRide' }} text="x" isDark={false} />
  );
  expect(names(view)).toEqual(['bike', 'road-variant']);
});

it('draws the badge glyph in a track row placeholder', async () => {
  const view = await render(
    <TrackRow
      name="Loop"
      points={[]}
      placeholderIcon={{ sport: 'GravelRide' }}
      count={{ value: 1, label: '1', icon: 'map-marker' }}
      onPress={jest.fn()}
      accessibilityLabel="Loop"
    />
  );
  expect(names(view)).toEqual(expect.arrayContaining(['bike', 'road-variant']));
});

it('draws the badge glyph in a menu row', async () => {
  const view = await render(
    <PaperProvider>
      <MenuPopup
        title="Sport"
        visible
        onDismiss={jest.fn()}
        entries={[{ key: 'g', label: 'Gravel', icon: { sport: 'GravelRide' }, onPress: jest.fn() }]}
      >
        <></>
      </MenuPopup>
    </PaperProvider>
  );
  expect(names(view)).toEqual(expect.arrayContaining(['bike', 'road-variant']));
});

it('draws the badge glyph in the activity popup stat', async () => {
  const { ActivityPopup } = require('@/features/maps/components/regional/ActivityPopup');
  const view = await render(
    <ActivityPopup
      selected={{
        activity: {
          id: 'g',
          bounds: [
            [46.1, 7.1],
            [46.2, 7.2],
          ],
          type: 'GravelRide',
          name: 'Gravel',
          date: 0,
          distance: 1000,
          duration: 60,
        },
        mapData: null,
        isLoading: false,
      }}
      bottom={0}
      onZoom={jest.fn()}
      onClose={jest.fn()}
      onViewDetails={jest.fn()}
    />
  );
  expect(names(view)).toEqual(expect.arrayContaining(['bike', 'road-variant']));
});
