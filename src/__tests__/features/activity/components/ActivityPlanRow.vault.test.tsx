/**
 * Scenario: an activity paired with a plan entry whose pairing stays in Veloq.
 *
 * Expected behaviour: the stay line says why, in words, for each reason the engine sends.
 * Regression: the reasons were looked up by name while the engine sends them as numbers, so the
 * line read as nothing at all.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { FfiPlanStay } from 'veloqrs';

import { initialiseI18n } from '@/i18n';
import { ActivityPlanStay } from '@/features/activity/components/ActivityPlanRow';

describe('ActivityPlanStay', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  it.each([
    [FfiPlanStay.EntryStays, 'Stays in Veloq: past entry'],
    [FfiPlanStay.NotThere, 'Stays in Veloq: the activity is not there'],
    [FfiPlanStay.Unpaired, 'Stays in Veloq: unpaired'],
    [FfiPlanStay.TheirsStands, 'Stays in Veloq: another pairing stands there'],
  ])('says why stay %s keeps the pairing here', (stay, words) => {
    render(<ActivityPlanStay stay={stay} />);

    expect(screen.getByTestId('activity-plan-stay')).toHaveTextContent(words);
  });
});
