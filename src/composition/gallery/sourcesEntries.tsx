import React from 'react';
import { View, useWindowDimensions } from 'react-native';
import {
  FfiDataKind,
  FfiNotifyTiming,
  FfiProviderAction,
  FfiProviderState,
  FfiSourceKind,
  FfiSourceScheme,
  FfiUpdateTiming,
  FfiWatchStanding,
  type FfiAccountScreenData,
  type FfiProvider,
  type FfiWatchFile,
  type FfiWellnessConnectors,
} from 'veloqrs';
import {
  SourceDetail,
  SourcesList,
  SourcesListView,
} from '@/features/settings/components/SourcesList';
import {
  WellnessConnectorOrder,
  WellnessConnectorOrderView,
  WellnessOrderFixture,
} from '@/features/settings/components/WellnessConnectorOrder';
import { WatchImportView } from '@/features/settings/components/WatchImportPage';
import type { WatchListing } from '@/features/settings/lib/watchImport';
import type { UsbWatchState } from '@/shared/native/usbWatch';
import { AccountScreenFixture } from '@/features/settings/hooks/useAccountScreen';
import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';
import type { GalleryEntry } from '@/shared/gallery/types';

/** The capture shrinks to its content, so a screen is given the width it is drawn for. */
function ScreenWidth({ children }: { children: React.ReactNode }) {
  const { width } = useWindowDimensions();
  return <View style={{ width }}>{children}</View>;
}

function entry<P>(e: GalleryEntry<P>): GalleryEntry {
  return e as unknown as GalleryEntry;
}

const noop = () => undefined;

/** A fixed answer time, so a picture drawn on another day shows the same line. */
const LAST_READ_AT = 1_766_000_000;

function provider(kind: FfiSourceKind, more: Partial<FfiProvider>): FfiProvider {
  return {
    kind,
    labelKey: SOURCE_NAME_KEY[kind],
    state: FfiProviderState.Connected.new(),
    actions: [FfiProviderAction.Remove],
    removal: {
      shared: [],
      onlyHere: 0,
      forgetsProfile: false,
      stops: [],
      hiddenPlanned: 0,
      waitingUploads: 0,
    },
    brings: [FfiDataKind.Activities],
    updates: FfiUpdateTiming.Open,
    ...more,
  };
}

function heldProvider(kind: FfiSourceKind, more: Partial<FfiProvider>): FfiProvider {
  return provider(kind, { brings: [], updates: FfiUpdateTiming.None, ...more });
}

function screenData(providers: FfiProvider[], addable: FfiSourceKind[]): FfiAccountScreenData {
  return {
    providers,
    removed: [],
    addable: addable.map((kind) => ({ kind, labelKey: SOURCE_NAME_KEY[kind] })),
    compare: { now: { rows: [], notify: FfiNotifyTiming.None }, adding: [] },
  };
}

interface ListFixture {
  data: FfiAccountScreenData;
}

interface OrderFixture {
  held: FfiWellnessConnectors;
}

/** An account holding intervals.icu and the Garmin key, with imported files still to add. */
const HELD_SOURCES: FfiAccountScreenData = {
  providers: [
    heldProvider(FfiSourceKind.Intervals, {
      scheme: FfiSourceScheme.Oauth,
      account: 'Invented Athlete',
      lastReadAt: LAST_READ_AT,
      brings: [FfiDataKind.Activities, FfiDataKind.Wellness, FfiDataKind.Fitness],
      updates: FfiUpdateTiming.Push,
      actions: [FfiProviderAction.PullNow, FfiProviderAction.Remove],
      removal: {
        stops: [],
        hiddenPlanned: 12,
        waitingUploads: 1,
        shared: [
          {
            kind: FfiSourceKind.Garmin,
            labelKey: SOURCE_NAME_KEY[FfiSourceKind.Garmin],
            rides: 38,
          },
        ],
        onlyHere: 142,
        forgetsProfile: true,
      },
    }),
    heldProvider(FfiSourceKind.Garmin, {
      scheme: FfiSourceScheme.PersonalKey,
      lastReadAt: LAST_READ_AT,
      brings: [FfiDataKind.Activities, FfiDataKind.Wellness],
      updates: FfiUpdateTiming.Pull,
    }),
  ],
  removed: [],
  addable: [{ kind: FfiSourceKind.Files, labelKey: SOURCE_NAME_KEY[FfiSourceKind.Files] }],
  compare: { now: { rows: [], notify: FfiNotifyTiming.None }, adding: [] },
};

const WELLNESS_ORDER: FfiWellnessConnectors = {
  order: [FfiSourceKind.Intervals, FfiSourceKind.Garmin],
  intervalsPullsGarmin: false,
};

interface WatchFixture {
  state: UsbWatchState;
  slow?: boolean;
  progress?: { done: number; total: number };
  listing?: WatchListing;
}

function watchFile(name: string, standing: FfiWatchStanding): FfiWatchFile {
  return { file: { folder: 'GARMIN/Activity', name, size: 48_000 }, standing };
}

/** Two activities the library lacks and one it probably holds, on an invented watch. */
const WATCH_LISTING: WatchListing = {
  info: { name: 'Invented Watch', serial: '0000000000', staging: '' },
  fresh: [
    watchFile('2026-12-20-07-30-00.fit', FfiWatchStanding.New),
    watchFile('2026-12-22-06-10-00.fit', FfiWatchStanding.New),
  ],
  probablyHeld: 1,
};

/** Sources screens the demo library cannot reach, drawn from a library that holds the sources. */
export const SOURCES_GALLERY_ENTRIES: readonly GalleryEntry[] = [
  entry<ListFixture>({
    id: 'sources-list',
    title: 'SourcesListView',
    source: 'src/features/settings/components/SourcesList.tsx',
    note: 'A demo library lists no sources, so the rows are drawn from fixed providers.',
    render: ({ data }) => (
      <ScreenWidth>
        <SourcesListView data={data} />
      </ScreenWidth>
    ),
    variants: [
      {
        name: 'two-sources',
        props: {
          data: screenData(
            [
              provider(FfiSourceKind.Intervals, {
                scheme: FfiSourceScheme.Oauth,
                account: 'Sam Rider',
                lastReadAt: LAST_READ_AT,
                updates: FfiUpdateTiming.Push,
              }),
              provider(FfiSourceKind.Garmin, {
                scheme: FfiSourceScheme.PersonalKey,
                lastReadAt: LAST_READ_AT,
                brings: [FfiDataKind.Activities, FfiDataKind.Wellness],
                updates: FfiUpdateTiming.Pull,
              }),
            ],
            [FfiSourceKind.Files]
          ),
        },
      },
      {
        name: 'added-source',
        props: {
          data: screenData(
            [
              provider(FfiSourceKind.Garmin, {
                scheme: FfiSourceScheme.PersonalKey,
                state: FfiProviderState.Reading.new(),
                brings: [FfiDataKind.Activities, FfiDataKind.Wellness],
                updates: FfiUpdateTiming.Pull,
              }),
            ],
            [FfiSourceKind.Intervals, FfiSourceKind.Files]
          ),
        },
      },
    ],
  }),
  entry<OrderFixture>({
    id: 'wellness-connector-order',
    title: 'WellnessConnectorOrderView',
    source: 'src/features/settings/components/WellnessConnectorOrder.tsx',
    note: 'The control shows only with two connectors held, which a demo library never has.',
    render: ({ held }) => (
      <ScreenWidth>
        <WellnessConnectorOrderView held={held} onWrite={noop} />
      </ScreenWidth>
    ),
    variants: [
      {
        name: 'two-connectors',
        props: {
          held: {
            order: [FfiSourceKind.Intervals, FfiSourceKind.Garmin],
            intervalsPullsGarmin: false,
          },
        },
      },
    ],
  }),
  entry<Record<string, never>>({
    id: 'sources-screen',
    title: 'Sources list and wellness order',
    source: 'src/features/settings/components/SourcesList.tsx',
    note: 'A demo library holds no sources, so the list and the order are drawn from a held state.',
    render: () => (
      <AccountScreenFixture.Provider value={HELD_SOURCES}>
        <WellnessOrderFixture.Provider value={WELLNESS_ORDER}>
          <ScreenWidth>
            <View>
              <SourcesList />
              <WellnessConnectorOrder />
            </View>
          </ScreenWidth>
        </WellnessOrderFixture.Provider>
      </AccountScreenFixture.Provider>
    ),
    variants: [{ name: 'held', props: {} }],
  }),
  entry<{ kind: FfiSourceKind }>({
    id: 'source-detail',
    title: 'A source page with its removal rows',
    source: 'src/features/settings/components/SourcesList.tsx',
    note: 'Drawn from a held state, since a demo library holds no sources.',
    render: ({ kind }) => (
      <AccountScreenFixture.Provider value={HELD_SOURCES}>
        <ScreenWidth>
          <SourceDetail kind={kind} />
        </ScreenWidth>
      </AccountScreenFixture.Provider>
    ),
    variants: [{ name: 'intervals', props: { kind: FfiSourceKind.Intervals } }],
  }),
  entry<WatchFixture>({
    id: 'watch-import',
    title: 'WatchImportView',
    source: 'src/features/settings/components/WatchImportPage.tsx',
    note: 'A demo library has no watch on a cable, so each state is drawn from a fixed session.',
    render: ({ state, slow, progress, listing }) => (
      <ScreenWidth>
        <WatchImportView
          state={state}
          slow={slow ?? false}
          progress={progress ?? null}
          listing={listing ?? null}
          importing={false}
          onAct={noop}
          onImport={noop}
        />
      </ScreenWidth>
    ),
    variants: [
      { name: 'needs-tap', props: { state: 'needsTap' } },
      { name: 'ready', props: { state: 'ready', listing: WATCH_LISTING } },
      { name: 'reading', props: { state: 'reading', progress: { done: 1, total: 2 } } },
      { name: 'preparing-slow', props: { state: 'preparing', slow: true } },
    ],
  }),
];
