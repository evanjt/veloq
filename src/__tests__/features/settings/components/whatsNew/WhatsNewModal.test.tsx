import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { WhatsNewModal } from '@/features/settings/components/whatsNew/WhatsNewModal';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { FfiBackupScope, settings } from 'veloqrs';
import { MapPreferencesProvider } from '@/features/settings/stores/MapPreferencesContext';
import { useAuthStore } from '@/shared/app/AuthStore';
import { StyleSheet, Modal } from 'react-native';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { advanceAnimationByTime } from '@/__tests__/__shared__/reanimatedJest';

jest.mock('@/features/settings/hooks/useGarminSignInUseful', () => ({
  useGarminSignInUseful: () => true,
}));
jest.mock('@/features/settings/hooks/useGarminOffer', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/hooks/useGarminOffer',
    [
      () => ({ useUsesGarmin: () => false }),
      () => ({ useUsesGarmin: () => true }),
      () => jest.requireActual('@/features/settings/hooks/useGarminOffer'),
    ]
  )
);

let mockKeyUnsaved: boolean | null = false;
jest.mock('@/features/settings/hooks/useBackupKeyUnsaved', () => ({
  useBackupKeyUnsaved: () => mockKeyUnsaved,
}));

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn().mockResolvedValue(null),
      setSetting: jest.fn().mockResolvedValue(undefined),
      removeSetting: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('@/shared/storage'),
  ])
);

jest.mock('@/features/settings/components/whatsNew/WhatsNewSlide', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/components/whatsNew/WhatsNewSlide',
    [
      () => ({
        WhatsNewSlide: () => null,
      }),
      () => jest.requireActual('@/features/settings/components/whatsNew/WhatsNewSlide'),
      () => {
        const { Text: PaperText } = jest.requireActual('react-native-paper');
        return {
          WhatsNewSlide: ({ title, body }: { title: string; body: string }) => (
            <>
              <PaperText>{title}</PaperText>
              <PaperText>{body}</PaperText>
            </>
          ),
        };
      },
    ]
  )
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      () => require('@/__tests__/__shared__/veloqrsStub'),
    ],
    1
  )
);

jest.mock('@shopify/react-native-skia', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@shopify/react-native-skia',
    [
      () => jest.requireActual('@shopify/react-native-skia'),
      () => {
        const { View } = require('react-native');
        const Nothing = () => null;
        return {
          Skia: { Path: { MakeFromSVGString: () => ({}) } },
          Canvas: View,
          RoundedRect: Nothing,
          Rect: Nothing,
          Path: Nothing,
          Circle: Nothing,
          Line: Nothing,
          DashPathEffect: Nothing,
          vec: (x: number, y: number) => ({ x, y }),
        };
      },
      () => {
        const { View } = require('react-native');
        const Nothing = () => null;
        return {
          Canvas: View,
          RoundedRect: Nothing,
          Path: Nothing,
          Circle: Nothing,
          Line: Nothing,
          DashPathEffect: Nothing,
          vec: (x: number, y: number) => ({ x, y }),
        };
      },
    ],
    1
  )
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/useWindowDimensions',
    [
      () => jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
      () => ({
        ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
        __esModule: true,
        default: () => ({ ...mockWindow }),
      }),
    ]
  )
);

jest.mock('@/features/settings/components/whatsNew/slides', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/components/whatsNew/slides',
    [
      () => jest.requireActual('@/features/settings/components/whatsNew/slides'),
      () => {
        const Empty = () => null;
        const slides = [
          {
            titleKey: 'tour.lighthouse',
            bodyKey: 'tour.lighthouseBody',
            icon: 'star',
            showMeRoute: '/',
          },
          { titleKey: 'tour.harbour', bodyKey: 'tour.harbourBody', icon: 'star' },
          { titleKey: 'tour.jetty', bodyKey: 'tour.jettyBody', icon: 'star', showMeRoute: '/' },
        ].map((slide) => ({ ...slide, Component: Empty }));
        return {
          getAllSlides: () => slides,
          getTutorialSlidesFor: () => slides,
          getSlidesSince: () => [],
          slideHolds: () => true,
          slideBodyKey: (slide: { bodyKey: string }) => slide.bodyKey,
        };
      },
    ]
  )
);

jest.mock('@/shared/native/useSyncStatus', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useSyncStatus', [
    () => jest.requireActual('@/shared/native/useSyncStatus'),
    () => ({
      ...jest.requireActual('@/shared/native/useSyncStatus'),
      useSyncStatus: () => mockSyncStatus,
      useSyncState: () => mockSyncState,
    }),
  ])
);

const mockWindow = { width: 750, height: 1334, scale: 2, fontScale: 1 };

let mockSyncState: number | null = null;

let mockSyncStatus: Record<string, unknown> | null = null;

const visible = { includeHiddenElements: false } as const;

const TITLES = ['tour.lighthouse', 'tour.harbour', 'tour.jetty'];

function tourTree() {
  return (
    <MapPreferencesProvider>
      <WhatsNewModal />
    </MapPreferencesProvider>
  );
}

function openTour() {
  useWhatsNewStore.setState({ isLoaded: true, lastSeenVersion: null, tourState: null });
  useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
  useWhatsNewStore.getState().startTour('tutorial');
  render(tourTree());
}

function buttonNames() {
  return screen
    .getAllByRole('button', visible)
    .map((button) => button.props.accessibilityLabel ?? '')
    .filter((name: string) => name.startsWith('whatsNew.'))
    .sort();
}

function exposedTitles() {
  return TITLES.filter((title) => screen.queryByText(title, visible) !== null);
}

afterAll(settleVariants);

describe('WhatsNewModal', () => {
  beforeAll(() => {
    useVariant('@/features/settings/hooks/useGarminOffer', 0);
    useVariant('@/features/settings/components/whatsNew/WhatsNewSlide', 0);
    useVariant('veloqrs', 1);
    useVariant('@shopify/react-native-skia', 1);
    useVariant('react-native-iap', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('@/features/settings/components/whatsNew/slides', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
  });

  describe('WhatsNewModal', () => {
    beforeAll(() => {
      useVariant('@/features/settings/hooks/useGarminOffer', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/features/settings/components/whatsNew/WhatsNewSlide', 0);
      useVariant('veloqrs', 1);
      useVariant('@shopify/react-native-skia', 1);
      useVariant('react-native-iap', 0);
    });

    describe('whatsNewDemoMode', () => {
      beforeAll(() => {
        useVariant('@/features/settings/hooks/useGarminOffer', 0);
        useVariant('@/features/settings/components/whatsNew/WhatsNewSlide', 0);
        useVariant('veloqrs', 0);
        useVariant('@shopify/react-native-skia', 0);
      });

      /**
       * Scenario: an athlete taps Try Demo, then returns to the login screen and signs in for real.
       *
       * Expected behaviour: neither opens the tour or marks it seen, so the feed card can
       * still offer it after the real sign-in.
       */

      describe('WhatsNewModal auto-open', () => {
        beforeEach(() => {
          useWhatsNewStore.setState({ isLoaded: true, lastSeenVersion: null, tourState: null });
        });

        it('stays closed in demo mode and after a real sign-in, and marks nothing seen', async () => {
          useAuthStore.setState({ isAuthenticated: true, isDemoMode: true });
          await render(
            <MapPreferencesProvider>
              <WhatsNewModal />
            </MapPreferencesProvider>
          );
          expect(useWhatsNewStore.getState().tourState).toBeNull();
          expect(useWhatsNewStore.getState().lastSeenVersion).toBeNull();

          await act(() => {
            useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
          });
          expect(useWhatsNewStore.getState().tourState).toBeNull();
          expect(useWhatsNewStore.getState().lastSeenVersion).toBeNull();
        });
      });
    });

    describe('whatsNewLastSlide', () => {
      beforeAll(() => {
        useVariant('@/features/settings/hooks/useGarminOffer', 1);
        useVariant('@/features/settings/components/whatsNew/WhatsNewSlide', 1);
        useVariant('veloqrs', 1);
        useVariant('@shopify/react-native-skia', 1);
      });

      /**
       * Scenario: the release notes opened from Settings in demo mode, walked to the last page.
       *
       * Expected behaviour: the last page shows its title and its picture, never an empty page, and
       * the pager sits in a slide area of no set height, so it takes the height of its pages rather
       * than sharing out a height that is not there, which drew every page at zero height.
       */

      it('shows the last release-notes page with its title and picture', () => {
        useWhatsNewStore.setState({ isLoaded: true, lastSeenVersion: null, tourState: null });
        useAuthStore.setState({ isAuthenticated: true, isDemoMode: true });
        useWhatsNewStore.getState().startTour('whatsNew');
        render(
          <MapPreferencesProvider>
            <WhatsNewModal />
          </MapPreferencesProvider>
        );
        while (screen.queryByTestId('whats-new-done') === null) {
          fireEvent.press(screen.getByTestId('whats-new-next'));
        }
        expect(screen.getByTestId('whats-new-done')).toBeTruthy();
        expect(screen.getAllByText('whatsNew.v050.changesTitle').length).toBeGreaterThan(0);
        expect(screen.getByTestId('tour-changes-050-picture')).toBeTruthy();
      });

      it('sizes the pager to its pages, since the slide area has no height of its own', () => {
        useWhatsNewStore.setState({ isLoaded: true, lastSeenVersion: null, tourState: null });
        useAuthStore.setState({ isAuthenticated: true, isDemoMode: true });
        useWhatsNewStore.getState().startTour('whatsNew');
        render(
          <MapPreferencesProvider>
            <WhatsNewModal />
          </MapPreferencesProvider>
        );
        const flexOf = (node: { props: { style?: unknown } }) =>
          (StyleSheet.flatten(node.props.style as never) as { flex?: number } | undefined)?.flex ??
          0;
        let row = screen.getByTestId('tab-page-0').parent;
        while (
          row &&
          (StyleSheet.flatten(row.props.style) as { flexDirection?: string } | undefined)
            ?.flexDirection !== 'row'
        ) {
          row = row.parent;
        }
        expect(row).not.toBeNull();
        expect(flexOf(screen.getByTestId('swipeable-tabs'))).toBe(0);
        expect(flexOf(row!)).toBe(0);
      });
    });

    describe('the recovery key slide in the update tour', () => {
      beforeEach(() => {
        useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
        useWhatsNewStore.setState({ isLoaded: true, lastSeenVersion: '0.4.0', tourState: null });
      });

      /**
       * Scenario: an athlete on 0.4.0 updates to 0.5.0 with automatic backup on. The update tour
       * opens on the 0.5.0 slides, and the recovery key slide is among them only while the key is
       * unsaved.
       *
       * Expected behaviour: with the key unsaved the tour leads with the recovery key slide; once it
       * is saved the slide is left out, and the other 0.5.0 slides still show.
       */

      it('leads the update tour with the recovery key slide while the key is unsaved', () => {
        mockKeyUnsaved = true;
        useWhatsNewStore.getState().startTour('whatsNew');
        render(tourTree());
        expect(screen.getAllByText('whatsNew.v050.backupKeyTitle').length).toBeGreaterThan(0);
      });

      it('leaves the recovery key slide out of the update tour once the key is saved', () => {
        mockKeyUnsaved = false;
        useWhatsNewStore.getState().startTour('whatsNew');
        render(tourTree());
        expect(screen.queryByText('whatsNew.v050.backupKeyTitle')).toBeNull();
        expect(
          screen.getAllByText('whatsNew.v050.garminSignInTitle', { includeHiddenElements: true })
            .length
        ).toBeGreaterThan(0);
      });
    });

    describe('the backup slide line', () => {
      const BACKUP_LINES = [
        'whatsNew.v030.backupBodyOn',
        'whatsNew.v030.backupBodyOff',
        'whatsNew.v030.backupBodyActivities',
        'whatsNew.v030.backupBodyWellness',
      ];

      beforeEach(() => {
        useVariant('@/features/settings/components/whatsNew/WhatsNewSlide', 2);
        useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
        useWhatsNewStore.setState({ isLoaded: true, lastSeenVersion: null, tourState: null });
        jest.mocked(settings.getBackupScopes).mockReturnValue([]);
      });

      /**
       * Scenario: an iPhone athlete with nothing turned on in Backup opens the tour. Automatic
       * backup carries the section names, edits and settings only.
       *
       * Expected behaviour: the backup slide draws the line for what this install carries, and
       * no other. With nothing on, the line says activities and wellness are left out, so it never
       * promises a library the athlete has not turned on.
       */
      it.each([
        ['nothing turned on', [], 'whatsNew.v030.backupBodyOff'],
        ['activities only', [FfiBackupScope.Activity], 'whatsNew.v030.backupBodyActivities'],
        ['wellness only', [FfiBackupScope.Wellness], 'whatsNew.v030.backupBodyWellness'],
        [
          'both turned on',
          [FfiBackupScope.Activity, FfiBackupScope.Wellness],
          'whatsNew.v030.backupBodyOn',
        ],
      ])('draws the line for %s, and only that line', (_, scopes, expected) => {
        jest.mocked(settings.getBackupScopes).mockReturnValue(scopes);
        useWhatsNewStore.getState().startTour('tutorial', ['backup']);
        render(tourTree());

        expect(screen.getByText(expected)).toBeTruthy();
        for (const line of BACKUP_LINES.filter((key) => key !== expected)) {
          expect(screen.queryByText(line)).toBeNull();
        }
      });
    });
  });
});

describe('whatsNewTourModal', () => {
  beforeAll(() => {
    useVariant('@/features/settings/hooks/useGarminOffer', 0);
    useVariant('@/features/settings/components/whatsNew/WhatsNewSlide', 2);
    useVariant('veloqrs', 0);
    useVariant('@shopify/react-native-skia', 0);
    useVariant('react-native-iap', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
    useVariant('@/features/settings/components/whatsNew/slides', 1);
    useVariant('@/shared/native/useSyncStatus', 1);
  });

  describe('whatsNewTourModal', () => {
    beforeAll(() => {
      useVariant('@/features/settings/hooks/useGarminOffer', 0);
      useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
      useVariant('@/shared/storage', 0);
      useVariant('@/features/settings/components/whatsNew/WhatsNewSlide', 2);
      useVariant('@/features/settings/components/whatsNew/slides', 1);
      useVariant('@/shared/native/useSyncStatus', 1);
    });

    /**
     * Scenario: the tour was an absolute overlay in the app's own window. Android back
     * went to the navigator underneath, the tab bar drew over its scrim, every slide sat
     * in the accessibility tree at once, and the footer faded the buttons that did not
     * apply to opacity 0 while leaving them pressable: on the first slide an invisible
     * Done ended the tour.
     *
     * Expected behaviour: the tour is a modal window that back closes, only the slide in
     * view is exposed, the footer holds only the buttons that apply to that slide, and
     * the position is a value a screen reader can read and adjust.
     */

    describe('the tour as a modal', () => {
      it('presents in its own window and closes on system back', () => {
        openTour();

        const modal = screen.UNSAFE_getByType(Modal);
        expect(modal.props.visible).toBe(true);
        expect(modal.props.transparent).toBe(true);
        expect(screen.getByTestId('whats-new-card').props.accessibilityViewIsModal).toBe(true);

        act(() => {
          modal.props.onRequestClose();
        });
        expect(useWhatsNewStore.getState().tourState).toBeNull();
      });

      it('offers Skip, Show me and Next on the first slide and nothing that is not shown', () => {
        openTour();

        expect(buttonNames()).toStrictEqual([
          'whatsNew.nextButton',
          'whatsNew.showMeButton',
          'whatsNew.skipButton',
        ]);
        expect(exposedTitles()).toStrictEqual(['tour.lighthouse']);
      });

      it('drops Show me on a slide with nowhere to show', () => {
        openTour();
        fireEvent.press(screen.getByRole('button', { name: 'whatsNew.nextButton' }));

        expect(buttonNames()).toStrictEqual(['whatsNew.nextButton', 'whatsNew.skipButton']);
        expect(exposedTitles()).toStrictEqual(['tour.harbour']);
      });

      it('offers Done and no Next or Skip on the last slide, and Done ends the tour', () => {
        openTour();
        fireEvent.press(screen.getByRole('button', { name: 'whatsNew.nextButton' }));
        fireEvent.press(screen.getByRole('button', { name: 'whatsNew.nextButton' }));

        expect(buttonNames()).toStrictEqual(['whatsNew.doneButton', 'whatsNew.showMeButton']);
        expect(exposedTitles()).toStrictEqual(['tour.jetty']);

        fireEvent.press(screen.getByRole('button', { name: 'whatsNew.doneButton' }));
        expect(useWhatsNewStore.getState().tourState).toBeNull();
      });

      it('reports the position and moves with the adjust actions', () => {
        openTour();

        const pager = () => screen.getByRole('adjustable', visible);
        expect(pager().props.accessibilityValue).toMatchObject({ min: 1, max: 3, now: 1 });

        fireEvent(pager(), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
        expect(pager().props.accessibilityValue).toMatchObject({ now: 2 });
        expect(exposedTitles()).toStrictEqual(['tour.harbour']);

        fireEvent(pager(), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
        fireEvent(pager(), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
        expect(pager().props.accessibilityValue).toMatchObject({ now: 1 });
        expect(useWhatsNewStore.getState().tourState).not.toBeNull();
      });
    });

    describe('the tour pager', () => {
      beforeEach(() => jest.useFakeTimers());
      afterEach(() => {
        mockWindow.width = 750;
        jest.useRealTimers();
      });

      it('pages through the shared pager, with no tab strip of its own', () => {
        openTour();

        expect(screen.getByTestId('swipeable-tabs')).toBeTruthy();
        expect(screen.queryByRole('tablist', visible)).toBeNull();
        expect(screen.queryByTestId('tab-indicator')).toBeNull();
        expect(screen.queryByTestId('whats-new-slide-row')).toBeNull();
      });

      it('keeps the current slide in view after a fold, split or rotation', () => {
        openTour();
        fireEvent.press(screen.getByRole('button', { name: 'whatsNew.nextButton' }));
        fireEvent.press(screen.getByRole('button', { name: 'whatsNew.nextButton' }));
        act(() => advanceAnimationByTime(300));
        expect(exposedTitles()).toStrictEqual(['tour.jetty']);

        mockWindow.width = 500;
        screen.rerender(tourTree());
        act(() => advanceAnimationByTime(300));

        expect(exposedTitles()).toStrictEqual(['tour.jetty']);
      });
    });
  });
});
