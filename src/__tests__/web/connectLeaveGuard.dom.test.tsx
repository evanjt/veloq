/**
 * @jest-environment jsdom
 *
 * Scenario: an athlete with unsaved changes to a workout follows a link to another screen, or only
 * types in the picker's filter.
 *
 * Expected behaviour: leaving the workout asks first and a refusal puts the address back; a change
 * to the filter text does not ask; a draft with no changes never asks.
 */

import { render } from '@testing-library/react';

import { leavesWorkout } from '../../../web/connect/workoutBuilder';
import { useLeaveGuard } from '../../../web/connect/useLeaveGuard';
import { leavesPage } from '../../../web/connect/router';

function Page(props: { changed: boolean }) {
  useLeaveGuard({ screen: 'workout', id: 'a', query: [] }, props.changed, 'Leave?', leavesWorkout);
  return null;
}

const navigate = (hash: string) => {
  history.replaceState(null, '', `${location.pathname}${hash}`);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
};

describe('leaving a workout with changes', () => {
  beforeEach(() => history.replaceState(null, '', `${location.pathname}#/workout/a`));

  it('asks, and puts the address back when the athlete stays', () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    render(<Page changed />);
    navigate('#/workouts');
    expect(confirm).toHaveBeenCalledWith('Leave?');
    expect(location.hash).toBe('#/workout/a');
    confirm.mockRestore();
  });

  it('lets the address move when the athlete leaves', () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    render(<Page changed />);
    navigate('#/workouts');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(location.hash).toBe('#/workouts');
    confirm.mockRestore();
  });

  vaultIt('does not ask for a filter change, or when nothing changed', () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    const view = render(<Page changed />);
    navigate('#/workout/a?q=press');
    expect(confirm).not.toHaveBeenCalled();
    view.unmount();
    render(<Page changed={false} />);
    navigate('#/workouts');
    expect(confirm).not.toHaveBeenCalled();
    expect(location.hash).toBe('#/workouts');
    confirm.mockRestore();
  });
});

function SectionDraft(props: { changed: boolean }) {
  useLeaveGuard({ screen: 'section', id: 's1', query: [] }, props.changed, 'Discard?', leavesPage);
  return null;
}

describe('leaving a section edit with changes', () => {
  beforeEach(() => history.replaceState(null, '', `${location.pathname}#/section/s1`));

  it('asks before the address moves to another section, and restores it on refusal', () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    render(<SectionDraft changed />);
    navigate('#/section/s2');
    expect(confirm).toHaveBeenCalledWith('Discard?');
    expect(location.hash).toBe('#/section/s1');
    confirm.mockRestore();
  });

  vaultIt('does not ask while the draft is unchanged', () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    render(<SectionDraft changed={false} />);
    navigate('#/section/s2');
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  });
});
