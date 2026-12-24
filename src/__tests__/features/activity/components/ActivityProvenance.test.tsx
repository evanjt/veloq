/**
 * Scenario: the detail read lists each part of a ride with the source that
 * gave it.
 *
 * Expected behaviour: parts from more than one source are listed with their
 * sources, an ordinary intervals.icu activity draws nothing, and a ride whose
 * parts all came from one source keeps its single line.
 */

import React from 'react';
import { configure, render, screen } from '@testing-library/react-native';
import { FfiSourceKind } from 'veloqrs';

import { ActivityProvenanceLine } from '@/features/activity/components/ActivityProvenance';

configure({ defaultIncludeHiddenElements: true });

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());
jest.mock('@/features/settings/light', () => ({ useGarminAccountShown: () => true }));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

jest.mock('@/shared/app/appLabel', () => ({
  readAppLabel: (id: string) => (id === 'com.example.rider' ? 'Example Rider' : null),
}));

const text = () => screen.getByTestId('activity-provenance').props.children as string;

describe('ActivityProvenanceLine', () => {
  it('lists a Garmin series beside intervals.icu figures', () => {
    render(
      <ActivityProvenanceLine
        provenance={FfiSourceKind.Garmin}
        suppliedParts={[
          { part: 'series', source: FfiSourceKind.Garmin },
          { part: 'figures', source: FfiSourceKind.Intervals },
        ]}
      />
    );
    expect(text()).toContain('"part":"activity.provenance.part.series"');
    expect(text()).toContain('"source":"activity.provenance.from.garmin"');
    expect(text()).toContain('"part":"activity.provenance.part.figures"');
    expect(text()).toContain('"source":"activity.provenance.from.intervals"');
  });

  it('names the source of a series a second recording filled', () => {
    render(
      <ActivityProvenanceLine
        provenance={FfiSourceKind.Phone}
        suppliedParts={[{ part: 'series', source: FfiSourceKind.Phone }]}
        filledSeries={[{ kind: 'heartrate', source: FfiSourceKind.Garmin }]}
      />
    );
    expect(text()).toContain('"source":"activity.provenance.from.phone"');
    expect(text()).toContain('"source":"activity.provenance.from.garmin"');
  });

  it('draws nothing for an ordinary intervals.icu activity', () => {
    render(
      <ActivityProvenanceLine
        provenance={FfiSourceKind.Intervals}
        suppliedParts={[
          { part: 'track', source: FfiSourceKind.Intervals },
          { part: 'figures', source: FfiSourceKind.Intervals },
        ]}
      />
    );
    expect(screen.queryByTestId('activity-provenance')).toBeNull();
  });

  it('keeps the one line when every part came from the phone', () => {
    render(
      <ActivityProvenanceLine
        provenance={FfiSourceKind.Phone}
        suppliedParts={[{ part: 'track', source: FfiSourceKind.Phone }]}
      />
    );
    expect(text()).toBe('activity.provenance.phone');
  });

  it('names no source that supplied nothing', () => {
    render(
      <ActivityProvenanceLine
        provenance={FfiSourceKind.Phone}
        suppliedParts={[{ part: 'track', source: FfiSourceKind.Phone }]}
      />
    );
    expect(text()).not.toContain('garmin');
  });

  it('names the app that wrote a health ride beside its store', () => {
    render(
      <ActivityProvenanceLine
        provenance={FfiSourceKind.HealthConnect}
        provenanceWriter="com.example.rider"
      />
    );
    expect(text()).toContain('"app":"Example Rider"');
    expect(text()).toContain('activity.provenance.healthConnectWriter');
  });

  it('keeps the store alone when the app has no name on this phone', () => {
    render(
      <ActivityProvenanceLine
        provenance={FfiSourceKind.HealthConnect}
        provenanceWriter="com.example.unknown"
      />
    );
    expect(text()).toBe('activity.provenance.healthConnect');
  });
});
