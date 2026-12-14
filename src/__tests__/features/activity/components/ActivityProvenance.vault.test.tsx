/**
 * Scenario: a ride's details say where its data was filled from.
 *
 * Expected behaviour: a ride filled from a Garmin file on this phone shows the
 * line with its accessible name equal to its text, and tapping it opens the
 * Garmin connector. An ordinary intervals.icu ride shows nothing.
 */

import React from 'react';
import { configure, fireEvent, render, screen } from '@testing-library/react-native';
import { FfiActivityProvenance } from 'veloqrs';

import { ActivityProvenanceLine } from '@/features/activity/components/ActivityProvenance';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useAuthStore } from '@/shared/app/AuthStore';

const mockNavigateTo = jest.fn();

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app/navigation', () => ({
  navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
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
    render(<ActivityProvenanceLine provenance={FfiActivityProvenance.GarminOnPhone} />);

    expect(screen.queryByTestId('activity-provenance')).toBeNull();
  });

  it('shows the Garmin line to an intervals.icu library with the choices empty', () => {
    useDebugStore.setState({ experimentalFeatures: {} });
    useAuthStore.setState({ authMethod: 'oauth', isDemoMode: false });
    render(<ActivityProvenanceLine provenance={FfiActivityProvenance.GarminOnPhone} />);

    expect(screen.getByTestId('activity-provenance')).toBeTruthy();
  });

  it('says a Garmin file filled the ride, labelled with the same words, and opens the connector', () => {
    render(<ActivityProvenanceLine provenance={FfiActivityProvenance.GarminOnPhone} />);

    expect(screen.getByText('activity.provenance.garminOnPhone')).toBeTruthy();
    const line = screen.getByLabelText('activity.provenance.garminOnPhone');
    fireEvent.press(line);
    expect(mockNavigateTo).toHaveBeenCalledWith('/garmin-connector');
  });

  it('says a file on this phone filled the ride, with nothing to open', () => {
    render(<ActivityProvenanceLine provenance={FfiActivityProvenance.FileOnPhone} />);

    expect(screen.getByTestId('activity-provenance')).toBeTruthy();
    expect(screen.getByText('activity.provenance.fileOnPhone')).toBeTruthy();
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });

  it("shows nothing for a ride that is intervals.icu's own copy", () => {
    render(<ActivityProvenanceLine provenance={FfiActivityProvenance.Intervals} />);

    expect(screen.queryByTestId('activity-provenance')).toBeNull();
    expect(screen.queryByText(/activity\.provenance\./)).toBeNull();
  });

  it('shows nothing before the detail read has answered', () => {
    render(<ActivityProvenanceLine provenance={null} />);

    expect(screen.queryByTestId('activity-provenance')).toBeNull();
  });
});
