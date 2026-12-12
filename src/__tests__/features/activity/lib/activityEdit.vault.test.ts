/**
 * Expected behaviour: the edit sheet stores only the fields that differ from the source, so a
 * field left as the source has it follows a later change at the source, and a blank name never
 * replaces the source's.
 */
import type { FfiActivityEdits } from 'veloqrs';

import { activityEditForm, activityEditOf } from '@/features/activity/lib/activityEdit';

jest.mock('@/shared/app/sheetRequest', () => ({ openSheet: jest.fn() }));

const SOURCE = { name: 'Morning Ride', sport: 'Ride', description: 'flat', rpe: 4 };

function edits(edited: FfiActivityEdits['edited'] = {}): FfiActivityEdits {
  return { edited, source: SOURCE };
}

describe('activityEditOf', () => {
  it('stores nothing for a form opened and saved as it was', () => {
    expect(activityEditOf(activityEditForm(edits()), SOURCE)).toEqual({});
  });

  it('stores each changed field and only those', () => {
    const form = { ...activityEditForm(edits()), name: '  Lake loop ', rpe: 7 };
    expect(activityEditOf(form, SOURCE)).toEqual({ name: 'Lake loop', rpe: 7 });
  });

  it('reads a blank name as the source’s and an emptied description as removed', () => {
    const form = { ...activityEditForm(edits()), name: '   ', description: '' };
    expect(activityEditOf(form, SOURCE)).toEqual({ description: '' });
  });

  it('opens on the athlete’s values and drops one set back to the source’s', () => {
    const form = activityEditForm(edits({ name: 'Commute', sport: 'GravelRide' }));
    expect(form.name).toBe('Commute');
    expect(activityEditOf({ ...form, sport: 'Ride' }, SOURCE)).toEqual({ name: 'Commute' });
  });

  it('opens with no effort when neither the athlete nor the source set one', () => {
    const form = activityEditForm({ edited: {}, source: {} });
    expect(form.rpe).toBeUndefined();
    expect(activityEditOf(form, {})).toEqual({});
  });
});
