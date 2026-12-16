/**
 * Scenario: the settings hub's account card sums up the library's providers.
 *
 * Expected behaviour: every connected provider is named; the first one needing attention is
 * shown with its state in place of the list; a demo session names itself only when the demo
 * banner is hidden, since the banner already says Demo mode while it shows.
 */
import type { TFunction } from 'i18next';

import { FfiProviderState, FfiSourceKind } from 'veloqrs';

import { accountSubtitle } from '@/features/settings/lib/accountSubtitle';

const t = ((key: string) => key) as unknown as TFunction;

const provider = (
  kind: FfiSourceKind,
  name: string,
  state: FfiProviderState = FfiProviderState.Connected.new()
) => ({
  kind,
  labelKey: `sources.kind.${name}`,
  state,
});

const intervals = provider(FfiSourceKind.Intervals, 'intervals');
const health = provider(FfiSourceKind.HealthConnect, 'healthConnect');
const garmin = (state?: FfiProviderState) => provider(FfiSourceKind.Garmin, 'garmin', state);

const subtitle = (
  providers: Parameters<typeof accountSubtitle>[0]['providers'],
  demo = false,
  demoBannerShown = true
) => accountSubtitle({ demo, demoBannerShown, providers }, t);

describe('accountSubtitle', () => {
  it('names every connected provider in the order given', () => {
    expect(subtitle([intervals, health])).toBe(
      'sources.kind.intervals, sources.kind.healthConnect'
    );
  });

  it('keeps a provider being read in the list', () => {
    expect(subtitle([intervals, garmin(FfiProviderState.Reading.new())])).toBe(
      'sources.kind.intervals, sources.kind.garmin'
    );
  });

  it.each([
    ['a Garmin key', garmin(FfiProviderState.KeyNeeded.new()), 'garmin: garmin.keyNeeded'],
    [
      'a sign-in',
      provider(FfiSourceKind.Intervals, 'intervals', FfiProviderState.KeyNeeded.new()),
      'intervals: sources.signInNeeded',
    ],
    [
      'a phone permission',
      provider(FfiSourceKind.HealthConnect, 'healthConnect', FfiProviderState.AccessNeeded.new()),
      'healthConnect: sources.needsAccess',
    ],
    [
      'a pause',
      garmin(FfiProviderState.Paused.new({ resumesAtMs: 0 })),
      'garmin: sources.pausedUntil',
    ],
  ])('reads %s owed in place of the list', (_name, owing, expected) => {
    expect(subtitle([health, owing])).toBe(`sources.kind.${expected}`);
  });

  it('reads the first of two providers needing attention', () => {
    expect(
      subtitle([
        provider(FfiSourceKind.Intervals, 'intervals', FfiProviderState.KeyNeeded.new()),
        garmin(FfiProviderState.KeyNeeded.new()),
      ])
    ).toBe('sources.kind.intervals: sources.signInNeeded');
  });

  it.each([undefined, []])('is absent with providers %p', (providers) => {
    expect(subtitle(providers)).toBeNull();
  });

  it('is absent for a demo session with the banner shown and no provider', () => {
    expect(subtitle([], true)).toBeNull();
  });

  it('names a demo session once the banner is hidden, before its providers', () => {
    expect(subtitle([], true, false)).toBe('settings.authDemo');
    expect(subtitle([garmin()], true, false)).toBe('settings.authDemo, sources.kind.garmin');
  });
});
