import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { router } from 'expo-router';
import { ScreenErrorBoundary } from '@/shared/ui/ScreenErrorBoundary';
import { GlobalErrorBoundary } from '@/shared/ui/GlobalErrorBoundary';
import { offerCrashLog, shareCrashLog } from '@/shared/app/supportLinks';
import { recordBoundaryCrash } from '@/shared/debug/boundaryCrash';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { recordCrash } from '@/shared/debug/crashLog';

jest.mock('@/shared/debug/boundaryCrash', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/debug/boundaryCrash', [
    () => ({ recordBoundaryCrash: jest.fn() }),
    () => jest.requireActual('@/shared/debug/boundaryCrash'),
  ])
);

jest.mock('@/shared/app/supportLinks', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/supportLinks', [
    () => ({
      shareCrashLog: jest.fn(async () => {}),
      offerCrashLog: jest.fn(async () => {}),
    }),
    () => jest.requireActual('@/shared/app/supportLinks'),
  ])
);

jest.mock('@/shared/app', () => {
  const { colors } = jest.requireActual('@/theme');
  return { useTheme: () => ({ isDark: false, colors }) };
});

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('@/shared/debug/crashLog', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/debug/crashLog',
    [
      () => jest.requireActual('@/shared/debug/crashLog'),
      () => ({
        ...jest.requireActual('@/shared/debug/crashLog'),
        recordCrash: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/useTheme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/useTheme',
    [
      () => jest.requireActual('@/shared/app/useTheme'),
      () => {
        const { colors } = jest.requireActual('@/theme');
        return { useTheme: () => ({ isDark: false, colors }) };
      },
    ],
    1
  )
);

function Broken(): React.ReactElement {
  throw new Error('render failed');
}

let consoleError: jest.SpyInstance;

let failing = true;

function BrokenScreenErrorBoundary() {
  const { Text } = require('react-native');
  if (failing) throw new Error('render failed');
  return <Text>loaded</Text>;
}

let canGoBack: jest.SpyInstance;

let segments: jest.SpyInstance;

const mockRecord = recordCrash as jest.MockedFunction<typeof recordCrash>;

function Boom(): React.ReactElement {
  throw new Error('the chart could not draw');
}

afterAll(settleVariants);

describe('ScreenErrorBoundary', () => {
  beforeAll(() => {
    useVariant('@/shared/debug/boundaryCrash', 0);
    useVariant('@/shared/app/supportLinks', 0);
    useVariant('@/shared/debug/crashLog', 1);
    useVariant('@/shared/app/useTheme', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('ScreenErrorBoundary', () => {
    beforeAll(() => {
      useVariant('@/shared/debug/boundaryCrash', 0);
      useVariant('@/shared/app/supportLinks', 0);
      useVariant('@/shared/debug/crashLog', 1);
    });

    describe('errorBoundaryCrashLog', () => {
      beforeAll(() => {
        useVariant('@/shared/app/supportLinks', 0);
        useVariant('@/shared/debug/crashLog', 0);
      });

      /**
       * Scenario: a screen or the whole app falls over, and the only way to send
       * the crash that caused it was a row deep in Settings, which the global
       * fallback cannot reach at all.
       *
       * Expected behaviour: the screen and global fallbacks each offer to share the
       * crash log, through the one share path Settings uses.
       */

      beforeEach(() => {
        (shareCrashLog as jest.Mock).mockClear();
        (offerCrashLog as jest.Mock).mockClear();
        consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
        jest.spyOn(router, 'canGoBack').mockReturnValue(false);
      });

      afterEach(() => {
        consoleError.mockRestore();
        jest.restoreAllMocks();
      });

      describe('the error fallbacks', () => {
        it('offer the crash log on a screen that threw', async () => {
          const { getByTestId } = await render(
            <ScreenErrorBoundary screenName="Orchard">
              <Broken />
            </ScreenErrorBoundary>
          );

          await fireEvent.press(getByTestId('error-share-crash-log'));
          expect(offerCrashLog).toHaveBeenCalledTimes(1);
        });

        it('offer the crash log when the whole app threw', async () => {
          const { getByTestId } = await render(
            <GlobalErrorBoundary>
              <Broken />
            </GlobalErrorBoundary>
          );

          const button = getByTestId('error-share-crash-log');
          expect(button.props.accessibilityRole ?? button.props.role).toBe('button');
          await fireEvent.press(button);
          expect(shareCrashLog).toHaveBeenCalledTimes(1);
        });
      });
    });

    describe('screenErrorBoundary', () => {
      beforeAll(() => {
        useVariant('@/shared/app/supportLinks', 1);
        useVariant('@/shared/debug/crashLog', 1);
      });

      afterAll(() => {
        jest.restoreAllMocks();
      });

      /**
       * Scenario: a screen throws on every render. On a tab, replacing to the Feed
       * would land on the screen that threw, so Back there needs history beneath it.
       * Outside the tabs a screen with no history, as one a cold link opened, can
       * still leave for the Feed.
       *
       * Expected behaviour: on a tab the fallback offers Back only with history, and
       * Retry still works without it. Outside the tabs Back is always offered, and
       * with no history it replaces to the Feed. The fallback label never shows and
       * still reaches the crash log as the screen.
       */

      beforeEach(() => {
        failing = true;
        (router.back as jest.Mock).mockClear();
        (router.replace as jest.Mock).mockClear();
        (recordBoundaryCrash as jest.Mock).mockClear();
        consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
        canGoBack = jest.spyOn(router, 'canGoBack');
        segments = jest
          .spyOn(jest.requireMock('expo-router'), 'useSegments')
          .mockReturnValue(['(tabs)'] as never);
      });

      afterEach(() => {
        consoleError.mockRestore();
        canGoBack.mockRestore();
        segments.mockRestore();
      });

      describe('the screen error fallback Back button on a tab', () => {
        it('is absent when the router has no history, and Retry still works', async () => {
          canGoBack.mockReturnValue(false);
          const { getByText, queryByText } = await render(
            <ScreenErrorBoundary>
              <BrokenScreenErrorBoundary />
            </ScreenErrorBoundary>
          );

          expect(queryByText('common.back')).toBeNull();
          failing = false;
          await fireEvent.press(getByText('common.retry'));
          expect(getByText('loaded')).toBeTruthy();
        });

        it('goes back when the router has history', async () => {
          canGoBack.mockReturnValue(true);
          const { getByText } = await render(
            <ScreenErrorBoundary>
              <BrokenScreenErrorBoundary />
            </ScreenErrorBoundary>
          );

          await fireEvent.press(getByText('common.back'));
          expect(router.back).toHaveBeenCalledTimes(1);
        });
      });

      describe('the screen error fallback Back button outside the tabs', () => {
        beforeEach(() => {
          segments.mockReturnValue(['section', '[id]'] as never);
        });

        it('is offered with no history and replaces to the Feed', async () => {
          canGoBack.mockReturnValue(false);
          const { getByText } = await render(
            <ScreenErrorBoundary>
              <BrokenScreenErrorBoundary />
            </ScreenErrorBoundary>
          );

          await fireEvent.press(getByText('common.back'));
          expect(router.back).not.toHaveBeenCalled();
          expect(router.replace).toHaveBeenCalledWith('/');
        });

        it('pops when the router has history', async () => {
          canGoBack.mockReturnValue(true);
          const { getByText } = await render(
            <ScreenErrorBoundary>
              <BrokenScreenErrorBoundary />
            </ScreenErrorBoundary>
          );

          await fireEvent.press(getByText('common.back'));
          expect(router.back).toHaveBeenCalledTimes(1);
          expect(router.replace).not.toHaveBeenCalled();
        });
      });

      describe('the screen error fallback label', () => {
        it('is not shown, while the crash log still receives it', async () => {
          canGoBack.mockReturnValue(false);
          const { queryByText, getByText } = await render(
            <ScreenErrorBoundary screenName="BackupSettings">
              <BrokenScreenErrorBoundary />
            </ScreenErrorBoundary>
          );

          expect(getByText('emptyState.error.title')).toBeTruthy();
          expect(queryByText('BackupSettings')).toBeNull();
          expect(recordBoundaryCrash).toHaveBeenCalledWith(
            expect.any(Error),
            expect.anything(),
            expect.objectContaining({ screen: 'BackupSettings' })
          );
        });
      });
    });
  });

  describe('screenErrorBoundaryCrashRecord', () => {
    beforeAll(() => {
      useVariant('@/shared/debug/boundaryCrash', 1);
      useVariant('@/shared/app/supportLinks', 1);
      useVariant('@/shared/debug/crashLog', 1);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: a screen, a component or a chart throws on a real device.
     *
     * Expected behaviour: the fallback appears and the crash is written to the
     * on-device log. Only the global boundary recorded, and the other three logged
     * to a console that release strips, so a crash caught below the global
     * boundary left no record at all. The stores surface no crash reports for this
     * app, so that log is the only record there is.
     */

    // The real `recordBoundaryCrash`, so what is asserted is the shape the
    // boundaries actually write, with only the sink itself replaced.

    /** React logs a caught error itself; the boundary is what is under test. */

    beforeEach(() => {
      jest.clearAllMocks();
      consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => consoleError.mockRestore());

    describe('an error caught below the global boundary is recorded', () => {
      it('records a screen crash, and says which screen', async () => {
        await render(
          <ScreenErrorBoundary screenName="Routes">
            <Boom />
          </ScreenErrorBoundary>
        );

        expect(mockRecord).toHaveBeenCalledWith(
          expect.objectContaining({
            source: 'react-boundary',
            message: 'the chart could not draw',
            fatal: false,
            screen: 'Routes',
          })
        );
      });
    });
  });
});
