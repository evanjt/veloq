/**
 * Scenario: with no run pace and no LTHR the Running block was not rendered at
 * all, which reads as a broken screen rather than as data that has not arrived.
 *
 * Expected behaviour: the section stays, and names the inputs the threshold
 * comes from rather than blaming a run count it never checks.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import { FfiThresholdPaceSource, RangeCoverage } from 'veloqrs';

import { initialiseI18n } from '@/i18n';
import { useUnitPreference } from '@/shared/app/UnitPreferenceStore';
import { FitnessTrendSections } from '@/features/fitness/components/sections/FitnessTrendSections';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));

/** Text that differs from what the formatter would print, so only the engine's can match. */
const ENGINE_PACE = {
  speed: 4.2,
  source: FfiThresholdPaceSource.Curve,
  metricText: '4:01',
  imperialText: '6:27',
};

function renderRunning(props: {
  thresholdPace?: typeof ENGINE_PACE | undefined;
  runLthr?: number;
}) {
  return render(
    <FitnessTrendSections
      sportMode="Running"
      timeRange="1m"
      powerZones={undefined}
      hrZones={undefined}
      periodCoverage={RangeCoverage.Loaded}
      eftpTrend={undefined}
      eftpCoverage={RangeCoverage.Loaded}
      thresholdPace={props.thresholdPace}
      runLthr={props.runLthr}
      decouplingSource={null}
    />
  );
}

describe('the running threshold section', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  vaultIt('stays on screen with neither a pace nor an LTHR', async () => {
    const tree = await renderRunning({});

    expect(tree.getByTestId('fitness-section-threshold')).toBeTruthy();
    expect(tree.getByTestId('fitness-threshold-empty')).toBeTruthy();
  });

  vaultIt(
    'names the missing LTHR and pace curve, not a run count, for an athlete with runs',
    async () => {
      const tree = await renderRunning({});

      const empty = tree.getByTestId('fitness-threshold-empty');
      expect(empty).not.toHaveTextContent(/not enough runs/i);
      expect(empty).toHaveTextContent(/LTHR/);
      expect(empty).toHaveTextContent(/pace curve/i);
    }
  );

  it("prints the engine's kilometre text when metric", async () => {
    useUnitPreference.setState({ unitPreference: 'metric' });
    const tree = await renderRunning({ thresholdPace: ENGINE_PACE });

    expect(tree.queryByTestId('fitness-threshold-empty')).toBeNull();
    expect(tree.getAllByText('4:01/km').length).toBeGreaterThan(0);
  });

  it("prints the engine's mile text when imperial", async () => {
    useUnitPreference.setState({ unitPreference: 'imperial' });
    const tree = await renderRunning({ thresholdPace: ENGINE_PACE });

    expect(tree.getAllByText('6:27/mi').length).toBeGreaterThan(0);
    expect(tree.queryByText('4:01/km')).toBeNull();
  });

  vaultIt('prints the pace once, in the tile, with no header figure', async () => {
    useUnitPreference.setState({ unitPreference: 'metric' });
    const tree = await renderRunning({ thresholdPace: ENGINE_PACE });

    expect(tree.queryByTestId('fitness-threshold-value')).toBeNull();
    expect(tree.getAllByText('4:01/km')).toHaveLength(1);
  });

  vaultIt('names critical speed and LTHR under Threshold, not lactate threshold pace', async () => {
    useUnitPreference.setState({ unitPreference: 'metric' });
    const tree = await renderRunning({ thresholdPace: ENGINE_PACE, runLthr: 172 });

    expect(tree.getByText('Threshold')).toBeTruthy();
    expect(tree.queryByText(/lactate/i)).toBeNull();
    expect(tree.getByText('Critical speed')).toBeTruthy();
    expect(tree.getByText('LTHR')).toBeTruthy();
  });

  it('names a pace the athlete set a threshold pace, not a critical speed', async () => {
    const tree = await renderRunning({
      thresholdPace: { ...ENGINE_PACE, source: FfiThresholdPaceSource.Set },
    });

    expect(tree.getByText('Threshold pace')).toBeTruthy();
    expect(tree.queryByText('Critical speed')).toBeNull();
  });

  it.each([FfiThresholdPaceSource.Curve, FfiThresholdPaceSource.Stored])(
    'names a measured pace a critical speed (%s)',
    async (source) => {
      const tree = await renderRunning({ thresholdPace: { ...ENGINE_PACE, source } });

      expect(tree.getByText('Critical speed')).toBeTruthy();
      expect(tree.queryByText('Threshold pace')).toBeNull();
    }
  );
});
