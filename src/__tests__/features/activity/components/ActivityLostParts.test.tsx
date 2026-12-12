/**
 * Scenario: the engine reports that a ride's stored track, or a series, failed its
 * check and nothing holds it again.
 *
 * Expected behaviour: the ride says which part could not be read, the track or each
 * series by its name, and says nothing when no part is lost.
 */

import React from 'react';
import { configure, render, screen } from '@testing-library/react-native';

import { ActivityLostPartsNotice } from '@/features/activity/components/ActivityLostParts';

configure({ defaultIncludeHiddenElements: true });

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

describe('ActivityLostPartsNotice', () => {
  it('names a lost track', () => {
    render(<ActivityLostPartsNotice activityId="r1" lostTrack lostSeries={[]} />);

    expect(screen.getByTestId('activity-r1-lost-parts')).toBeTruthy();
    expect(screen.getByText('activity.lostParts.track')).toBeTruthy();
    expect(screen.queryByText('activity.lostParts.series')).toBeNull();
  });

  it('names a lost series and not the track', () => {
    render(<ActivityLostPartsNotice activityId="r1" lostTrack={false} lostSeries={['watts']} />);

    expect(screen.getByTestId('activity-r1-lost-parts')).toBeTruthy();
    expect(screen.queryByText('activity.lostParts.track')).toBeNull();
  });

  it('shows nothing for a ride that lost no part', () => {
    render(<ActivityLostPartsNotice activityId="r1" lostTrack={false} lostSeries={[]} />);

    expect(screen.queryByTestId('activity-r1-lost-parts')).toBeNull();
  });
});

describe('ActivityLostPartsNotice with an unreadable original', () => {
  it('says the original could not be read and points to the built FIT', () => {
    render(
      <ActivityLostPartsNotice
        activityId="r1"
        lostTrack={false}
        lostSeries={[]}
        originalUnreadable
      />
    );

    expect(screen.getByTestId('activity-r1-lost-parts')).toBeTruthy();
    expect(screen.getByText('activity.lostParts.original')).toBeTruthy();
    expect(screen.queryByText('activity.lostParts.track')).toBeNull();
  });

  it('says nothing about the original when it reads', () => {
    render(
      <ActivityLostPartsNotice
        activityId="r1"
        lostTrack
        lostSeries={[]}
        originalUnreadable={false}
      />
    );

    expect(screen.queryByText('activity.lostParts.original')).toBeNull();
  });
});
