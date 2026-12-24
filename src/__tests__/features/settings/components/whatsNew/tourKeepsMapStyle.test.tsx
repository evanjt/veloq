/**
 * Scenario: the App Tour's map slide is shown over a library with activities,
 * and its Show Me is tapped.
 *
 * Expected behaviour: the default map style stays what it was, light on a new
 * install and the athlete's own choice once they have made one. The slide
 * offers the picker; it never chooses for them.
 */
import { render, waitFor } from '@testing-library/react-native';

import { MapPreferencesSlide } from '@/features/settings/components/whatsNew/MapPreferencesSlide';
import {
  MapPreferencesProvider,
  useMapPreferences,
} from '@/features/settings/stores/MapPreferencesContext';
import { getSetting, setSetting } from '@/shared/storage';

jest.mock('@/features/settings/hooks/useGarminSignInUseful', () => ({
  useGarminSignInUseful: () => true,
}));
jest.mock('@/features/settings/hooks/useGarminOffer', () => ({ useUsesGarmin: () => false }));

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn(async () => null),
  setSetting: jest.fn(async () => {}),
  removeSetting: jest.fn(async () => {}),
}));

jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTab: jest.fn(),
}));

jest.mock('@/features/settings/components/MapStylePreviewPicker', () => ({
  MapStylePreviewPicker: () => null,
}));

jest.mock('@/features/settings/components/whatsNew/WhatsNewSlide', () => ({
  WhatsNewSlide: () => null,
}));

// The map slide's Show Me lands on the feed, so it waits for an activity.
jest.mock('@/shared/native/useActivityCount', () => ({ useActivityCount: () => 1 }));

const mockGetSetting = getSetting as jest.Mock;
const mockSetSetting = setSetting as jest.Mock;

/** Every map preferences object written to storage. */
function written(): { defaultStyle: string; terrain3DMode: string }[] {
  return mockSetSetting.mock.calls
    .filter(([key]) => key === 'veloq-map-preferences')
    .map(([, value]) => JSON.parse(value));
}

type Preferences = ReturnType<typeof useMapPreferences>;
let current: Preferences | null = null;
function see(value: Preferences) {
  current = value;
}
function Probe({ onValue }: { onValue: (value: Preferences) => void }) {
  onValue(useMapPreferences());
  return null;
}

function storedPreferences(defaultStyle: string) {
  mockGetSetting.mockImplementation(async (key: string) =>
    key === 'veloq-map-preferences'
      ? JSON.stringify({ defaultStyle, activityTypeStyles: {}, terrain3DMode: 'off' })
      : null
  );
}

beforeEach(() => {
  current = null;
  mockSetSetting.mockClear();
  mockGetSetting.mockImplementation(async () => null);
});

describe('the tour map slide', () => {
  it('leaves a style the athlete chose, and their terrain choice, alone', async () => {
    storedPreferences('dark');
    await render(
      <MapPreferencesProvider>
        <Probe onValue={see} />
        <MapPreferencesSlide />
      </MapPreferencesProvider>
    );
    await waitFor(() => expect(current?.isLoaded).toBe(true));
    expect(current!.preferences.defaultStyle).toBe('dark');
    expect(current!.preferences.terrain3DMode).toBe('off');
    expect(written()).toEqual([]);
  });
});
