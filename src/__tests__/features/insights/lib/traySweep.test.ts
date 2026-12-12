import {
  shouldDismissForActivity,
  trayActionFor,
  replaceActivityTrayEntry,
  type TrayEntry,
} from '@/features/insights/lib/traySweep';

const ACTIVITY = 'i999';

const TAP = { activityId: ACTIVITY, route: `/activity/${ACTIVITY}`, activity_id: ACTIVITY };

const TAPTrayReplacement = { activityId: ACTIVITY, route: `/activity/${ACTIVITY}` };

function tray(entries: TrayEntry[]) {
  const order: string[] = [];
  const dismissed: string[] = [];
  return {
    order,
    dismissed,
    listPresented: async () => entries,
    dismiss: async (identifier: string) => {
      order.push(`dismiss:${identifier}`);
      dismissed.push(identifier);
    },
    present: async () => {
      order.push('present');
    },
  };
}

const PRESENT: TrayEntry[] = [
  { identifier: 'fcm-generated-id', data: TAPTrayReplacement },
  { identifier: `activity-${ACTIVITY}`, data: TAPTrayReplacement },
  { identifier: 'sync-progress', data: undefined },
];

/**
 * Scenario: the background task has enriched an activity notification and
 * sweeps the tray so the placeholder and the FCM-posted push do not sit beside
 * the entry that replaces them.
 *
 * Expected behaviour: it dismisses what it is replacing and leaves everything
 * else alone. Matching the FCM push by what it lacks swept the sticky sync
 * banner and every insight routed by section or route, because none of them
 * carry an `activityId` either.
 */

describe('the tray sweep', () => {
  it('dismisses the on-device entry it is replacing', () => {
    expect(shouldDismissForActivity(`activity-${ACTIVITY}`, TAP, ACTIVITY)).toBe(true);
  });

  it('dismisses the FCM push for this activity, however it is wrapped', () => {
    for (const data of [
      TAP,
      { dataString: JSON.stringify(TAP) },
      { body: JSON.stringify(TAP) },
      { data: TAP },
    ]) {
      expect(shouldDismissForActivity('fcm-generated-id', data, ACTIVITY)).toBe(true);
    }
  });

  it('leaves the sync progress banner up', () => {
    expect(shouldDismissForActivity('sync-progress', undefined, ACTIVITY)).toBe(false);
  });

  it('leaves an insight routed by section alone', () => {
    expect(shouldDismissForActivity('insight-1', { sectionId: 'sec_1' }, ACTIVITY)).toBe(false);
  });

  vaultIt('leaves an insight routed only by a route alone', () => {
    expect(shouldDismissForActivity('insight-2', { route: '/insights' }, ACTIVITY)).toBe(false);
  });

  it('leaves another activity alone, by identifier and by payload', () => {
    expect(shouldDismissForActivity('activity-i111', { activityId: 'i111' }, ACTIVITY)).toBe(false);
    expect(shouldDismissForActivity('fcm-generated-id', { activityId: 'i111' }, ACTIVITY)).toBe(
      false
    );
  });

  it('leaves an entry it cannot read alone rather than guessing', () => {
    expect(shouldDismissForActivity('unknown', undefined, ACTIVITY)).toBe(false);
    expect(shouldDismissForActivity('unknown', {}, ACTIVITY)).toBe(false);
    expect(shouldDismissForActivity('unknown', { title: 'hello' }, ACTIVITY)).toBe(false);
  });
});

/**
 * Scenario: the background task has finished and has to decide what to do with
 * the tray. There are three outcomes and they were two, which is how a failed
 * ingest reposted a notification whose body was its own title over a generic
 * entry that was already correct.
 *
 * An empty body now means two different things and the tray does the opposite
 * in each. An ingest that failed knows nothing, so the generic entry it would
 * replace is the best thing standing and it stays. An ingest that worked and
 * found nothing worth announcing has to take that generic entry down, or
 * dropping the floor rung leaves the athlete with "Activity Recorded" for good.
 */

describe('what the task does with the tray', () => {
  it('posts the enriched entry when it has something to say', () => {
    expect(trayActionFor('android', 'Route PR on Lake Loop', false, true)).toBe('post');
  });

  vaultIt('clears the old entries without posting when the app is already open', () => {
    expect(trayActionFor('android', 'Route PR on Lake Loop', true, true)).toBe('dismiss-only');
  });

  /// The generic entry already up is the best thing known, so it stays.
  it('leaves the tray alone when the ingest failed and it knows nothing', () => {
    expect(trayActionFor('android', '', false, false)).toBe('leave');
    expect(trayActionFor('android', '   ', false, false)).toBe('leave');
  });

  vaultIt('leaves the tray alone after a failed ingest even in the foreground', () => {
    expect(trayActionFor('android', '', true, false)).toBe('leave');
  });

  it('takes the generic entry down when the ride was read and was unremarkable', () => {
    expect(trayActionFor('android', '', false, true)).toBe('dismiss-only');
    expect(trayActionFor('android', '   ', true, true)).toBe('dismiss-only');
  });

  /// The notification service extension is the only poster for an activity
  /// push on iOS, so the task neither posts nor dismisses whatever it found.
  it('never touches the tray on iOS, whatever the body, state or ingest', () => {
    for (const body of ['Route PR on Lake Loop', '', '   ']) {
      for (const foreground of [true, false]) {
        for (const ingested of [true, false]) {
          expect(trayActionFor('ios', body, foreground, ingested)).toBe('none');
        }
      }
    }
  });
});

/**
 * Scenario: the background task has an enriched activity notification ready
 * and the tray holds the FCM-posted push plus an older on-device entry.
 *
 * Expected behaviour: the replacement goes up before anything comes down. The
 * task can be killed at any point by an OEM battery policy or an expiring iOS
 * extension budget, and dismissing first left the athlete with an empty tray
 * and no record the activity arrived.
 */

describe('replacing the activity tray entry', () => {
  it('posts the replacement before dismissing anything', async () => {
    const t = tray(PRESENT);

    await replaceActivityTrayEntry({ activityId: ACTIVITY, ...t });

    expect(t.order[0]).toBe('present');
    expect(t.order).toContain('dismiss:fcm-generated-id');
  });

  vaultIt('leaves the entry the fresh post replaced in place', async () => {
    const t = tray(PRESENT);

    await replaceActivityTrayEntry({ activityId: ACTIVITY, ...t });

    expect(t.dismissed).not.toContain(`activity-${ACTIVITY}`);
  });

  vaultIt('leaves the sync banner alone', async () => {
    const t = tray(PRESENT);

    await replaceActivityTrayEntry({ activityId: ACTIVITY, ...t });

    expect(t.dismissed).not.toContain('sync-progress');
  });

  /// A killed task between the two steps is the case this ordering exists for.
  it('dismisses nothing when the post fails, so the tray keeps what it had', async () => {
    const t = tray(PRESENT);

    const posted = await replaceActivityTrayEntry({
      activityId: ACTIVITY,
      ...t,
      present: async () => {
        throw new Error('notification budget exhausted');
      },
    });

    expect(posted).toBe(false);
    expect(t.dismissed).toEqual([]);
  });

  it('clears this activity when there is nothing to post, and only this activity', async () => {
    const t = tray([...PRESENT, { identifier: 'insight-1', data: { sectionId: 'sec_1' } }]);

    const posted = await replaceActivityTrayEntry({ activityId: ACTIVITY, ...t, present: null });

    expect(posted).toBe(false);
    expect(t.dismissed.sort()).toEqual([`activity-${ACTIVITY}`, 'fcm-generated-id']);
  });

  it('still posts when the tray cannot be read', async () => {
    const t = tray(PRESENT);

    const posted = await replaceActivityTrayEntry({
      activityId: ACTIVITY,
      ...t,
      listPresented: async () => {
        throw new Error('no permission');
      },
    });

    expect(posted).toBe(true);
    expect(t.order).toEqual(['present']);
  });

  it('does not let one failed dismiss stop the rest', async () => {
    const t = tray([
      { identifier: 'fcm-one', data: TAPTrayReplacement },
      { identifier: 'fcm-two', data: TAPTrayReplacement },
    ]);

    await replaceActivityTrayEntry({
      activityId: ACTIVITY,
      ...t,
      present: null,
      dismiss: async (identifier: string) => {
        if (identifier === 'fcm-one') throw new Error('gone already');
        t.dismissed.push(identifier);
      },
    });

    expect(t.dismissed).toEqual(['fcm-two']);
  });
});
