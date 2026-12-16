/**
 * Scenario: a ride's details say where its data was filled from.
 *
 * Expected behaviour: a ride filled from a Garmin file on this phone shows the
 * line with its accessible name equal to its text, and tapping it opens the
 * Garmin connector. An ordinary intervals.icu ride shows nothing.
 */

import React from 'react';
import { configure, fireEvent, render, screen } from '@testing-library/react-native';
import { FfiSourceKind } from 'veloqrs';

import { ActivityProvenanceLine } from '@/features/activity/components/ActivityProvenance';
import { ActivityZonesContent } from '@/features/activity/components/ActivityZonesCard';
import { activityRecord } from '@/__tests__/__shared__/activityRecord';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useAuthStore } from '@/shared/app/AuthStore';

const mockNavigateTo = jest.fn();

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app/navigation', () => ({
  navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
}));

jest.mock('@/features/activity/components/HRZonesChart', () => ({ HRZonesChart: () => null }));
jest.mock('@/features/activity/components/ActivityGarminSwap', () => ({
  ActivityGarminSwap: () => null,
}));

configure({ defaultIncludeHiddenElements: true });

describe('ActivityProvenanceLine', () => {
  beforeEach(() => {
    mockNavigateTo.mockClear();
    useAuthStore.setState({ authMethod: null, isDemoMode: false });
    useDebugStore.setState({
      experimentalFeatures: { garminUpdate: true },
    });
  });

  it("shows nothing for a Garmin-filled ride in a demo while Garmin's switch is off", () => {
    useDebugStore.setState({ experimentalFeatures: {} });
    useAuthStore.setState({ authMethod: 'demo', isDemoMode: true });
    render(<ActivityProvenanceLine provenance={FfiSourceKind.Garmin} />);

    expect(screen.queryByTestId('activity-provenance')).toBeNull();
  });

  it('shows the Garmin line to an intervals.icu library with the choices empty', () => {
    useDebugStore.setState({ experimentalFeatures: {} });
    useAuthStore.setState({ authMethod: 'oauth', isDemoMode: false });
    render(<ActivityProvenanceLine provenance={FfiSourceKind.Garmin} />);

    expect(screen.getByTestId('activity-provenance')).toBeTruthy();
  });

  it('says a Garmin file filled the ride, labelled with the same words, and opens the connector', () => {
    render(<ActivityProvenanceLine provenance={FfiSourceKind.Garmin} />);

    expect(screen.getByText('activity.provenance.garminOnPhone')).toBeTruthy();
    const line = screen.getByLabelText('activity.provenance.garminOnPhone');
    fireEvent.press(line);
    expect(mockNavigateTo).toHaveBeenCalledWith('/garmin-connector');
  });

  it('says a file on this phone filled the ride, with nothing to open', () => {
    render(<ActivityProvenanceLine provenance={FfiSourceKind.Files} />);

    expect(screen.getByTestId('activity-provenance')).toBeTruthy();
    expect(screen.getByText('activity.provenance.fileOnPhone')).toBeTruthy();
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });

  it.each([
    [FfiSourceKind.Phone, 'phone'],
    [FfiSourceKind.HealthConnect, 'healthConnect'],
    [FfiSourceKind.AppleHealth, 'appleHealth'],
  ])('names where a ride from source %s came from', (kind, word) => {
    render(<ActivityProvenanceLine provenance={kind} />);

    expect(screen.getByText(`activity.provenance.${word}`)).toBeTruthy();
  });

  it("shows nothing for a ride that is intervals.icu's own copy", () => {
    render(<ActivityProvenanceLine provenance={FfiSourceKind.Intervals} />);

    expect(screen.queryByTestId('activity-provenance')).toBeNull();
    expect(screen.queryByText(/activity\.provenance\./)).toBeNull();
  });

  it('shows nothing before the detail read has answered', () => {
    render(<ActivityProvenanceLine provenance={null} />);

    expect(screen.queryByTestId('activity-provenance')).toBeNull();
  });
});

describe('the zones card', () => {
  const zones = [{ seconds: 60 }] as never;
  const foot = (zonesComputedHere: boolean, hrZones = zones) =>
    render(
      <ActivityZonesContent
        activity={activityRecord({ id: 'ride-1' })}
        activityId="ride-1"
        hrZones={hrZones}
        zonesComputedHere={zonesComputedHere}
      />
    );

  it('says Veloq worked the zones out only when it did and there are zones', async () => {
    await foot(true);
    expect(screen.getByTestId('zones-computed-here')).toBeTruthy();

    await foot(false);
    expect(screen.queryByTestId('zones-computed-here')).toBeNull();

    await foot(true, [] as never);
    expect(screen.queryByTestId('zones-computed-here')).toBeNull();
  });
});
