import React from 'react';
import { render } from '@testing-library/react-native';
import { PreviewRunCost } from '@/features/routes/components/preview/PreviewRunCost';
import type { PreviewResult } from '../../../../../../modules/veloqrs/src/delegates/preview';
import { initialiseI18n } from '@/i18n';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    () => jest.requireActual('react-i18next'),
  ])
);

const POOL: PreviewResult['pool'] = { activities: 214, empty: 0, unreadable: 0 };

function renderCost(pool: PreviewResult['pool'], elapsedMs: number) {
  return render(<PreviewRunCost pool={pool} elapsedMs={elapsedMs} />);
}

afterAll(settleVariants);

describe('PreviewRunCost', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
  });

  /**
   * The engine measures every preview run and the numbers used to stop at the
   * FFI. `pool.activities` and `elapsedMs` cross into `PreviewResult` and nothing
   * read either, so a run over a whole riding area looked the same as a run over
   * three rides.
   *
   * The scope line is part of the same surface: the picker chooses a centre and
   * the run covers the component connected to it, which the area box implies is
   * not so.
   */

  describe('the preview run cost', () => {
    it('reports the pool the engine loaded and how long it took', async () => {
      const { getByTestId } = await renderCost(POOL, 3210);
      const text = getByTestId('preview-run-cost').props.children;
      expect(text).toContain('"count":214');
      expect(text).toContain('"duration":"3.2 s"');
    });

    vaultIt('says the run is not bounded by the picked area', async () => {
      const { getByTestId } = await renderCost(POOL, 100);
      expect(getByTestId('preview-run-scope')).toBeTruthy();
    });

    vaultIt('holds an unreadable count back until there is one', async () => {
      const { queryByTestId } = await renderCost(POOL, 100);
      expect(queryByTestId('preview-run-unreadable')).toBeNull();
    });

    it('reports unreadable tracks when the pool carries them', async () => {
      const { getByTestId } = await renderCost({ activities: 214, empty: 1, unreadable: 3 }, 100);
      expect(getByTestId('preview-run-unreadable').props.children).toContain('"count":3');
    });

    vaultIt('reads a single-activity pool as ordinary rather than as an error', async () => {
      const { getByTestId, queryByTestId } = await renderCost(
        { activities: 1, empty: 0, unreadable: 0 },
        40
      );
      expect(getByTestId('preview-run-cost').props.children).toContain('"count":1');
      expect(queryByTestId('preview-run-unreadable')).toBeNull();
    });

    vaultIt('reads a sub-second run in milliseconds rather than as 0.0 s', async () => {
      const { getByTestId } = await renderCost(POOL, 40);
      expect(getByTestId('preview-run-cost').props.children).toContain('"duration":"40 ms"');
    });
  });
});

vaultDescribe('PreviewRunCostPlurals', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
  });

  // Mock split: react-i18next is the real instance, for singular and plural forms
  /**
   * Scenario: a preview pool of one activity read "1 activities analysed" and a
   * single unreadable track read "1 tracks could not be read".
   *
   * Expected behaviour: both lines take the singular at one and the plural
   * otherwise, through the real i18n instance rather than an echo of the key.
   */

  describe('the preview run cost sentences', () => {
    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    it('reads one analysed activity in the singular', async () => {
      const { getByTestId } = await render(
        <PreviewRunCost pool={{ activities: 1, empty: 0, unreadable: 0 }} elapsedMs={40} />
      );
      expect(getByTestId('preview-run-cost').props.children).toBe('1 activity analysed in 40 ms');
    });

    it('reads two analysed activities in the plural', async () => {
      const { getByTestId } = await render(
        <PreviewRunCost pool={{ activities: 2, empty: 0, unreadable: 0 }} elapsedMs={40} />
      );
      expect(getByTestId('preview-run-cost').props.children).toBe('2 activities analysed in 40 ms');
    });

    it('reads one unreadable track in the singular', async () => {
      const { getByTestId } = await render(
        <PreviewRunCost pool={{ activities: 5, empty: 0, unreadable: 1 }} elapsedMs={40} />
      );
      expect(getByTestId('preview-run-unreadable').props.children).toBe(
        '1 track could not be read'
      );
    });

    it('reads two unreadable tracks in the plural', async () => {
      const { getByTestId } = await render(
        <PreviewRunCost pool={{ activities: 5, empty: 0, unreadable: 2 }} elapsedMs={40} />
      );
      expect(getByTestId('preview-run-unreadable').props.children).toBe(
        '2 tracks could not be read'
      );
    });
  });
});
