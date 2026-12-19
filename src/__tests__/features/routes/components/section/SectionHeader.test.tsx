import React from 'react';
import { render, within, fireEvent } from '@testing-library/react-native';
import { SectionHeader } from '@/features/routes/components/section/SectionHeader';
import { DirectionLines } from '@/features/routes/components/section/DirectionLines';
import type { FrequentSection } from '@/types';
import { sectionActionChips } from '@/features/routes/lib/sectionActionChips';
import { i18n, initialiseI18n } from '@/i18n';
import { darkColors, typography } from '@/theme';
import { StyleSheet } from 'react-native';
import type { FfiDirectionLine } from 'veloqrs';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/features/routes/components/SectionMapView', () => ({
  SectionMapView: () => null,
}));

let mockDark = false;
jest.mock('@/shared/app/useTheme', () => {
  const actual = jest.requireActual('@/shared/app/useTheme');
  return { ...actual, useTheme: () => ({ ...actual.useTheme(), isDark: mockDark }) };
});

jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useMetricSystem: () => true,
}));

const SECTION: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 8,
  createdAt: '2026-01-01T00:00:00Z',
};

const legacyHeartRate = { avgHr: { bpm: 163, laps: 2, ofLaps: 8 } };

const CLIMB: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
  elevationGainM: 90,
  avgGradePercent: 7.5,
  maxGradePercent: 12,
  klass: 'climb',
  isLift: true,
};

function renderHeader(partlyExcluded: boolean) {
  const chips = sectionActionChips({
    sectionType: 'auto',
    isUserDefined: false,
    pinnedVersion: 2,
  });
  return render(
    <SectionHeader
      section={CLIMB}
      activityColor="#000000"
      iconName="bike"
      activityCount={3}
      customName={null}
      onSaveName={jest.fn()}
      chips={chips}
      partlyExcluded={partlyExcluded}
    />
  );
}

const SECTIONSectionHeaderRealI18n: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1400,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
};

const line = (best: number, avg: number, record: boolean): FfiDirectionLine => ({
  bestTimeSecs: best,
  bestEstimated: false,
  bestIsRecord: record,
  avgTimeSecs: avg,
});

function header(props: Record<string, unknown>) {
  return render(
    <>
      <SectionHeader
        section={SECTIONSectionHeaderRealI18n}
        activityColor="#000000"
        iconName="bike"
        activityCount={26}
        customName={null}
        onSaveName={jest.fn()}
        firstDate={new Date('2026-01-05T00:00:00Z')}
        lastDate={new Date('2026-03-09T00:00:00Z')}
        {...props}
      />
      <DirectionLines
        forwardLine={null}
        reverseLine={null}
        basis="time"
        onShowRecord={undefined}
        {...props}
      />
    </>
  );
}

const BASE: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
};

async function renderHeaderSectionLiftBadge(section: FrequentSection, onUnflagLift?: () => void) {
  return await render(
    <SectionHeader
      section={section}
      onUnflagLift={onUnflagLift}
      activityColor="#000000"
      iconName="bike"
      activityCount={3}
      customName={null}
      onSaveName={jest.fn()}
    />
  );
}

afterAll(settleVariants);

describe('SectionHeader', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: laps carry heart rate only where a stream covered the traversal, so
   * a mean over them read as "Avg HR 163 (2/8)" in the section header.
   *
   * Expected behaviour: the header shows distance, traversals and terrain, and no
   * heart rate figure, whatever the section's laps carry.
   */

  // A caller still holding a heart rate summary must not get it on screen.

  describe('the section header stats', () => {
    it('shows no heart rate figure or coverage', async () => {
      const tree = await render(
        <SectionHeader
          section={SECTION}
          activityColor="#000000"
          iconName="bike"
          activityCount={8}
          customName={null}
          onSaveName={jest.fn()}
          {...legacyHeartRate}
        />
      );

      expect(tree.queryByText(/163/)).toBeNull();
      expect(tree.queryByText(/sections\.avgHr/)).toBeNull();
      expect(tree.getByText(/sections\.traversalsCount.*"count":8/)).toBeTruthy();
    });
  });
});

describe('SectionHeaderKeysOnly', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 1);
  });

  // Mock split: react-i18next returns keys only

  /**
   * Scenario: a climbing section that is pinned, partly excluded and flagged as lift ground.
   * Expected behaviour: the grades join the stats line, and the kept state and the lift flag are
   * words beside the date line. None of them is a block of its own under the numbers.
   */

  describe('section header folds its extra rows into the peek lines', () => {
    vaultIt('draws no grades row, status line or lift badge block', async () => {
      const tree = await renderHeader(true);

      expect(tree.queryByTestId('section-detail-grades')).toBeNull();
      expect(tree.queryByTestId('section-status-line')).toBeNull();
      expect(tree.queryByTestId('section-lift-badge')).toBeNull();
    });

    it('states the grades in the stats line', async () => {
      const tree = await renderHeader(false);
      const stats = within(tree.getByTestId('section-detail-stats'));

      expect(stats.getByText(/7\.5/)).toBeTruthy();
      expect(stats.getByText(/maxGradeValue/)).toBeTruthy();
    });

    it('states the kept state and the lift flag as words beside the date line', async () => {
      const tree = await renderHeader(true);

      expect(tree.getByTestId('section-pinned-version')).toBeTruthy();
      expect(tree.getByTestId('section-partly-excluded')).toBeTruthy();
      expect(tree.getByTestId('section-lift-state')).toBeTruthy();
      expect(tree.queryByTestId('section-accepted')).toBeNull();
    });
  });
});

describe('SectionHeaderRealI18n', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 2);
  });

  // Mock split: react-i18next is the real instance, where the main file returns keys with values
  /**
   * Scenario: an out-and-back section on its card, each direction with its own best and average
   * from the engine's read.
   *
   * Expected behaviour: one line under the stats reads each direction's best beside its average,
   * forward then reverse, with its direction cue. The stats line carries no best of its own, so
   * the reverse best is stated and no best is stated twice.
   */

  beforeAll(async () => {
    await initialiseI18n('en-AU');
    await i18n.changeLanguage('en-AU');
  });

  describe('section card direction line', () => {
    it("states each direction's own best and average, and the stats line states no best", async () => {
      const { getByTestId } = await header({
        forwardLine: line(409, 432, true),
        reverseLine: line(418, 450, false),
      });

      expect(getByTestId('section-direction-line-forward')).toHaveTextContent('PR 6:49 · 7:12 avg');
      expect(getByTestId('section-direction-line-reverse')).toHaveTextContent(
        '6:58 best · 7:30 avg'
      );
      expect(getByTestId('section-direction-line-forward-cue')).toBeTruthy();
      expect(getByTestId('section-detail-stats')).not.toHaveTextContent(/6:49|6:58|PR|best/);
    });

    it('keeps the header to the name and one meta line, with the direction lines apart', async () => {
      const { getByTestId } = await header({
        forwardLine: line(409, 432, true),
        reverseLine: line(418, 450, false),
      });
      const peek = within(getByTestId('section-card-peek'));

      expect(peek.queryByTestId('section-direction-lines')).toBeNull();
      expect(
        within(getByTestId('section-detail-stats')).getByTestId('section-card-date-line')
      ).toBeTruthy();
    });

    it('names a record outside the range as a press that shows its ride', async () => {
      const onShowRecord = jest.fn();
      const { getByTestId, getByLabelText } = await header({
        forwardLine: {
          ...line(430, 440, false),
          recordTimeSecs: 409,
          recordActivityId: 'old-ride',
        },
        reverseLine: null,
        onShowRecord,
      });

      expect(getByTestId('section-direction-line-forward')).toHaveTextContent('7:10 best');
      expect(getByTestId('section-direction-record-forward')).toHaveTextContent('PR 6:49');
      fireEvent.press(getByLabelText('PR 6:49, show the activity'));
      expect(onShowRecord).toHaveBeenCalledWith('old-ride', 'forward');
    });

    vaultIt("sets the record press and the average in the line's own type", async () => {
      const { getByTestId, getByText } = await header({
        forwardLine: null,
        reverseLine: {
          ...line(430, 440, false),
          recordTimeSecs: 409,
          recordActivityId: 'old-ride',
        },
        onShowRecord: jest.fn(),
      });

      expect(getByTestId('section-direction-record-reverse-label')).toHaveTextContent('PR 6:49');
      expect(getByTestId('section-direction-record-reverse-label')).toHaveStyle(
        typography.bodyBold
      );
      expect(getByText(/avg/)).toHaveStyle(typography.bodyBold);
    });

    vaultIt('draws one direction when only one has attempts', async () => {
      const { getByTestId, queryByTestId } = await header({
        forwardLine: null,
        reverseLine: line(418, 450, true),
      });

      expect(getByTestId('section-direction-line-reverse')).toHaveTextContent('PR 6:58 · 7:30 avg');
      expect(queryByTestId('section-direction-line-forward')).toBeNull();
    });

    vaultIt('draws no line until the attempts are read', async () => {
      const { queryByTestId } = await header({ forwardLine: null, reverseLine: null });

      expect(queryByTestId('section-direction-lines')).toBeNull();
    });
  });
});

describe('sectionLiftBadge', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 1);
  });

  // The binding registers a TurboModule at import time. A hook on this screen's
  // import path compares against one of its generated enums, so the stub is the
  // module here.

  /**
   * Scenario: the detector flags a section whose ground is mostly a lift, the
   * flag survives every layer down to `isLift` on the FFI record, and no screen
   * draws it, so a section that looks wrong has nothing saying why.
   * Expected behaviour: a flagged section carries a badge in the detail header,
   * an unflagged one carries nothing, and the badge takes nothing away from the
   * name or its rename affordance.
   */

  // The barrel pulls react-native-iap in through useDonation, so it is replaced
  // rather than spread: the header only needs the unit preference from it.

  describe('section lift badge', () => {
    vaultIt('badges a section the detector flagged as lift ground', async () => {
      const tree = await renderHeaderSectionLiftBadge({ ...BASE, isLift: true });

      expect(tree.getByTestId('section-lift-state')).toBeTruthy();
    });

    vaultIt('shows nothing on a section that is not lift ground', async () => {
      expect(
        await (
          await renderHeaderSectionLiftBadge({ ...BASE, isLift: false })
        ).queryByTestId('section-lift-state')
      ).toBeNull();
    });

    vaultIt('shows nothing when the flag never arrived', async () => {
      expect(
        await (await renderHeaderSectionLiftBadge(BASE)).queryByTestId('section-lift-state')
      ).toBeNull();
    });

    vaultIt('leaves the name and its rename affordance alone', async () => {
      const tree = await renderHeaderSectionLiftBadge({
        ...BASE,
        name: 'Top Station',
        isLift: true,
      });

      expect(tree.getByText('Top Station')).toBeTruthy();
      expect(tree.getByTestId('section-rename-button')).toBeTruthy();
      expect(tree.getByTestId('section-lift-state')).toBeTruthy();
    });

    it('takes the flag off when the badge is pressed', async () => {
      const onUnflagLift = jest.fn();
      const tree = await renderHeaderSectionLiftBadge({ ...BASE, isLift: true }, onUnflagLift);

      await fireEvent.press(tree.getByTestId('section-lift-state'));

      expect(onUnflagLift).toHaveBeenCalledTimes(1);
    });

    vaultIt('still draws the badge when nothing can take the flag off', async () => {
      const tree = await renderHeaderSectionLiftBadge({ ...BASE, isLift: true });

      expect(tree.getByTestId('section-lift-state')).toBeTruthy();
      expect(tree.queryByTestId('section-lift-unflag', { includeHiddenElements: true })).toBeNull();
    });

    vaultIt('offers the unflag affordance only alongside a handler', async () => {
      const tree = await renderHeaderSectionLiftBadge({ ...BASE, isLift: true }, jest.fn());

      expect(tree.getByTestId('section-lift-unflag', { includeHiddenElements: true })).toBeTruthy();
    });
  });

  describe('section traversal count scope', () => {
    async function renderScoped(extra: Partial<React.ComponentProps<typeof SectionHeader>>) {
      return await render(
        <SectionHeader
          section={BASE}
          activityColor="#000000"
          iconName="bike"
          activityCount={22}
          customName={null}
          onSaveName={jest.fn()}
          {...extra}
        />
      );
    }

    vaultIt(
      'names the sport and the range when the section spans sports and the range is not all time',
      async () => {
        const tree = await renderScoped({ scopeSport: 'Run', sportsOffered: 2, scopeRange: '6m' });

        expect(tree.getByText('sections.traversalsCount')).toBeTruthy();
        expect(tree.getByTestId('section-card-date-line')).toHaveTextContent(
          'activityTypes.Run · period.long.6m'
        );
      }
    );

    vaultIt('names only the range for a single-sport section', async () => {
      const tree = await renderScoped({ scopeSport: 'Ride', sportsOffered: 1, scopeRange: '1y' });

      expect(tree.getByText('sections.traversalsCount')).toBeTruthy();
      expect(tree.getByTestId('section-card-date-line')).toHaveTextContent('period.long.1y');
    });

    vaultIt('adds nothing for a single-sport section over all time', async () => {
      const tree = await renderScoped({ scopeSport: 'Ride', sportsOffered: 1, scopeRange: 'all' });

      expect(tree.getByText('sections.traversalsCount')).toBeTruthy();
      expect(tree.queryByTestId('section-card-date-line')).toBeNull();
    });
  });
});

vaultDescribe('the section sheet date line', () => {
  afterEach(() => {
    mockDark = false;
  });

  it('is the secondary date line rather than a bold figure in the dark theme', async () => {
    mockDark = true;
    const tree = await header({});
    const style = StyleSheet.flatten(tree.getByTestId('section-card-date-line').props.style);

    expect(style).toMatchObject({ color: darkColors.textSecondary });
    expect(style.fontWeight).toBe(typography.bodyCompact.fontWeight);
    expect(style.fontSize).toBe(typography.bodyCompact.fontSize);
  });
});
