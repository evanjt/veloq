import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { WhatsNewModal } from '@/features/settings/components/whatsNew/WhatsNewModal';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { MapPreferencesProvider } from '@/features/settings/stores/MapPreferencesContext';
import { useAuthStore } from '@/shared/app/AuthStore';
import { StyleSheet, Modal } from 'react-native';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { WhatsNewSlide } from '@/features/settings/components/whatsNew/WhatsNewSlide';
import { HeatmapSlide } from '@/features/settings/components/whatsNew/HeatmapSlide';
import { TOUR_PICTURE_FLOOR, tourPictureSpace } from '@/features/settings/lib/tour/tourSlideFit';
import { SyncState } from 'veloqrs';
import { advanceAnimationByTime } from '@/__tests__/__shared__/reanimatedJest';
import { readdirSync } from 'fs';
import { join } from 'path';
import { WHATS_NEW_SLIDES } from '@/features/settings/components/whatsNew/slides';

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
          WhatsNewSlide: ({ title }: { title: string }) => <PaperText>{title}</PaperText>,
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

function layout(height: number) {
  return { nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } };
}

function drawnHeight(tree: Awaited<ReturnType<typeof render>>): number {
  const frame = tree.getByTestId('tour-slide-picture');
  const height = StyleSheet.flatten(frame.props.style)?.height;
  expect(typeof height).toBe('number');
  return height as number;
}

function renderSlide(availableHeight: number) {
  return render(
    <WhatsNewSlide icon="grid" title="Title" body="Body" availableHeight={availableHeight}>
      <HeatmapSlide />
    </WhatsNewSlide>
  );
}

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

function layOutFooter(row: number, widths: { skip: number; showMe: number; next: number }) {
  const layout = (width: number) => ({
    nativeEvent: { layout: { x: 0, y: 0, width, height: 40 } },
  });
  // The footer pads its row by 24 on each side.
  fireEvent(screen.getByTestId('whats-new-footer'), 'layout', layout(row + 48));
  fireEvent(screen.getByTestId('whats-new-skip-slot'), 'layout', layout(widths.skip));
  fireEvent(screen.getByTestId('whats-new-show-me-slot'), 'layout', layout(widths.showMe));
  fireEvent(screen.getByTestId('whats-new-next-slot'), 'layout', layout(widths.next));
}

const LOCALES_DIR = join(__dirname, '../../../../../i18n/locales');

function lookup(tree: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], tree);
}

const INSIGHTS_TABS = ['insights', 'strength', 'routes', 'sections', 'debug'];

function slideRoutes(version: string): (string | undefined)[] {
  return WHATS_NEW_SLIDES[version].map((slide) => slide.showMeRoute);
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

        vaultIt('keeps the tour navigation discoverable by role and text', async () => {
          useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
          useWhatsNewStore.getState().startTour('tutorial');
          await render(
            <MapPreferencesProvider>
              <WhatsNewModal />
            </MapPreferencesProvider>
          );

          for (const label of ['whatsNew.skipButton', 'whatsNew.nextButton']) {
            expect(screen.getByText(label)).toBeTruthy();
            expect(screen.getByRole('button', { name: label })).toBeTruthy();
          }

          await fireEvent.press(screen.getByText('whatsNew.skipButton'));
          expect(useWhatsNewStore.getState().tourState).toBeNull();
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
        expect(screen.getAllByText('whatsNew.v050.courseTitle').length).toBeGreaterThan(0);
        expect(screen.getByTestId('tour-release-picture')).toBeTruthy();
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
  });

  vaultDescribe('WhatsNewSlide', () => {
    beforeAll(() => {
      useVariant('@/features/settings/hooks/useGarminOffer', 2);
      useVariant('@/shared/storage', 1);
      useVariant('@/features/settings/components/whatsNew/WhatsNewSlide', 1);
      useVariant('veloqrs', 0);
      useVariant('@shopify/react-native-skia', 2);
      useVariant('react-native-iap', 0);
    });

    /**
     * Scenario: the App Tour opens on a short phone, or at a large font scale, and
     * the slide's title and body leave less room than the picture drawn under them.
     *
     * Expected behaviour: the picture is drawn smaller, inside the space the slide
     * has, rather than at its own size and cut off by the card at the bottom. Once
     * it is at its floor the title and body scroll above it, so no text is clipped
     * and the picture is never dropped.
     */

    describe('a tour slide picture on a short screen', () => {
      it('is drawn inside the space the title and body leave it', async () => {
        const tree = await renderSlide(320);
        await fireEvent(tree.getByTestId('tour-slide-header'), 'layout', layout(140));
        await fireEvent(tree.getByTestId('tour-slide-picture-content'), 'layout', layout(220));

        const space = tourPictureSpace(320, 140);
        expect(space).toBeLessThan(220);
        expect(drawnHeight(tree)).toBeLessThanOrEqual(space);
        expect(drawnHeight(tree)).toBeGreaterThan(0);
      });

      it('shrinks again when a larger font scale grows the title and body', async () => {
        const tree = await renderSlide(320);
        await fireEvent(tree.getByTestId('tour-slide-picture-content'), 'layout', layout(220));
        await fireEvent(tree.getByTestId('tour-slide-header'), 'layout', layout(100));
        const before = drawnHeight(tree);

        await fireEvent(tree.getByTestId('tour-slide-header'), 'layout', layout(160));
        expect(drawnHeight(tree)).toBeLessThan(before);
        expect(drawnHeight(tree)).toBeLessThanOrEqual(tourPictureSpace(320, 160));
      });

      it('is drawn at its own size when the screen has room for it', async () => {
        const tree = await renderSlide(900);
        await fireEvent(tree.getByTestId('tour-slide-header'), 'layout', layout(140));
        await fireEvent(tree.getByTestId('tour-slide-picture-content'), 'layout', layout(220));

        expect(drawnHeight(tree)).toBe(220);
      });
    });

    describe('a tour slide whose title and body outgrow the slide', () => {
      function scrollerOf(tree: Awaited<ReturnType<typeof render>>) {
        return tree.getByTestId('tour-slide-text');
      }

      it('scrolls the title and body and keeps the picture at its floor', async () => {
        const tree = await renderSlide(320);
        await fireEvent(tree.getByTestId('tour-slide-picture-content'), 'layout', layout(220));
        await fireEvent(tree.getByTestId('tour-slide-header'), 'layout', layout(420));

        const scroller = scrollerOf(tree);
        expect(scroller.props.scrollEnabled).toBe(true);
        expect(scroller.props.showsVerticalScrollIndicator).toBe(true);
        expect(within(scroller).getByText('Body')).toBeTruthy();
        expect(within(scroller).getByText('Title')).toBeTruthy();

        expect(drawnHeight(tree)).toBe(220 * TOUR_PICTURE_FLOOR);
        const textHeight = StyleSheet.flatten(scroller.props.style)?.maxHeight;
        expect(textHeight).toBe(320 - 24 - 24 - 220 * TOUR_PICTURE_FLOOR);
      });

      it('does not scroll when the title and body fit', async () => {
        const tree = await renderSlide(900);
        await fireEvent(tree.getByTestId('tour-slide-picture-content'), 'layout', layout(220));
        await fireEvent(tree.getByTestId('tour-slide-header'), 'layout', layout(140));

        expect(scrollerOf(tree).props.scrollEnabled).toBe(false);
        expect(StyleSheet.flatten(scrollerOf(tree).props.style)?.maxHeight).toBeUndefined();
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

    describe('the tour footer on a narrow card', () => {
      vaultIt('keeps Skip, Show me and Next in one row when they fit', () => {
        openTour();
        layOutFooter(248, { skip: 52, showMe: 96, next: 60 });

        expect(screen.queryByTestId('whats-new-show-me-row')).toBeNull();
        const row = within(screen.getByTestId('whats-new-nav-row'));
        expect(row.getByTestId('whats-new-skip')).toBeTruthy();
        expect(row.getByTestId('whats-new-show-me')).toBeTruthy();
        expect(row.getByTestId('whats-new-next')).toBeTruthy();
      });

      vaultIt(
        'puts Show me in a row of its own above Skip and Next when the labels do not fit',
        () => {
          openTour();
          layOutFooter(208, { skip: 106, showMe: 100, next: 62 });

          const showMeRow = screen.getByTestId('whats-new-show-me-row');
          expect(within(showMeRow).getByTestId('whats-new-show-me')).toBeTruthy();
          expect(within(showMeRow).queryByTestId('whats-new-skip')).toBeNull();
          expect(within(showMeRow).queryByTestId('whats-new-next')).toBeNull();

          const navRow = screen.getByTestId('whats-new-nav-row');
          expect(within(navRow).getByTestId('whats-new-skip')).toBeTruthy();
          expect(within(navRow).getByTestId('whats-new-next')).toBeTruthy();
          expect(within(navRow).queryByTestId('whats-new-show-me')).toBeNull();

          const footer = screen.getByTestId('whats-new-footer');
          const order = footer.children.map((child) =>
            typeof child === 'string' ? child : child.props.testID
          );
          expect(order.indexOf('whats-new-show-me-row')).toBeLessThan(
            order.indexOf('whats-new-nav-row')
          );

          fireEvent.press(screen.getByTestId('whats-new-show-me'));
          expect(useWhatsNewStore.getState().tourState?.exploring).toBe(true);
        }
      );

      vaultIt('keeps the stacked footer, and Done in it, on the last slide', () => {
        openTour();
        layOutFooter(208, { skip: 106, showMe: 100, next: 62 });
        fireEvent.press(screen.getByTestId('whats-new-next'));
        fireEvent.press(screen.getByTestId('whats-new-next'));

        expect(screen.getByTestId('whats-new-show-me-row')).toBeTruthy();
        expect(
          within(screen.getByTestId('whats-new-nav-row')).getByTestId('whats-new-done')
        ).toBeTruthy();
        expect(screen.queryByTestId('whats-new-skip')).toBeNull();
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

    describe('the first-load line on the tour', () => {
      afterEach(() => {
        mockSyncState = null;
        mockSyncStatus = null;
      });

      vaultIt('shows while the first sync runs, and hides once it is done', () => {
        mockSyncState = SyncState.Syncing;
        mockSyncStatus = { state: SyncState.Syncing };
        openTour();
        expect(screen.getByTestId('tour-first-load-line')).toBeTruthy();

        mockSyncState = SyncState.Idle;
        mockSyncStatus = { state: SyncState.Idle };
        screen.rerender(tourTree());
        expect(screen.queryByTestId('tour-first-load-line')).toBeNull();
      });
    });
  });

  vaultDescribe('whatsNewSlides', () => {
    beforeAll(() => {
      useVariant('@/features/settings/hooks/useGarminOffer', 2);
      useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
      useVariant('@/shared/storage', 1);
      useVariant('@/features/settings/components/whatsNew/WhatsNewSlide', 1);
      useVariant('@/features/settings/components/whatsNew/slides', 0);
      useVariant('@/shared/native/useSyncStatus', 0);
    });

    /**
     * Scenario: the 0.4.0 sections slide is shared by the tour and What's New, and the tour can open
     * over a library with no sections yet.
     *
     * Expected behaviour: it offers no Show Me into the section preview, which the tour keeps out.
     */

    /** The sub-tabs the insights screen accepts as a route param. */

    describe("the tour's Show Me targets", () => {
      it('offers the 0.4.0 sections slide no Show Me', () => {
        const slide = WHATS_NEW_SLIDES['0.4.0'].find(
          (s) => s.titleKey === 'whatsNew.v040.rebuiltTitle'
        );
        expect(slide).toBeDefined();
        expect(slide?.showMeRoute).toBeUndefined();
        expect(slideRoutes('0.4.0')).not.toContain('/detection-preview');
      });

      it('translates every tip wherever its slide is translated', () => {
        for (const file of readdirSync(LOCALES_DIR).filter((name) => name.endsWith('.json'))) {
          const strings = require(join(LOCALES_DIR, file));
          for (const slides of Object.values(WHATS_NEW_SLIDES)) {
            for (const slide of slides) {
              if (!slide.showMeTip || lookup(strings, slide.titleKey) === undefined) continue;
              expect([file, typeof lookup(strings, slide.showMeTip)]).toEqual([file, 'string']);
            }
          }
        }
      });

      it('leaves the 0.3.0 insights slide on the insights sub-tab', () => {
        expect(slideRoutes('0.3.0')).toContain('/insights');
      });

      it('names a sub-tab the insights screen accepts wherever one is given', () => {
        for (const slides of Object.values(WHATS_NEW_SLIDES)) {
          for (const slide of slides) {
            const [path, query] = (slide.showMeRoute ?? '').split('?');
            if (path !== '/insights' || !query) continue;
            const tab = new URLSearchParams(query).get('tab');
            expect(INSIGHTS_TABS).toContain(tab);
          }
        }
      });

      it('gives every slide that offers Show Me a route to go to', () => {
        for (const slides of Object.values(WHATS_NEW_SLIDES)) {
          for (const slide of slides) {
            if (slide.showMeRoute === undefined) continue;
            expect(slide.showMeRoute.startsWith('/')).toBe(true);
          }
        }
      });
    });
  });
});
