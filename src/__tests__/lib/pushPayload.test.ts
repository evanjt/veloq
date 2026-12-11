import {
  extractPushPayload,
  linkWakeOf,
  tapTargetFromPushData,
} from '@/features/insights/lib/pushPayload';

const WORKER_PAYLOAD = {
  event_type: 'ACTIVITY_UPLOADED',
  athlete_id: 'i12345',
  activity_id: 'a99',
};

describe('extractPushPayload', () => {
  it('reads the dataString shape (iOS JSON string wrap)', () => {
    const result = extractPushPayload({ data: { dataString: JSON.stringify(WORKER_PAYLOAD) } });
    expect(result.eventType).toBe('ACTIVITY_UPLOADED');
    expect(result.activityId).toBe('a99');
    expect(result.athleteId).toBe('i12345');
    expect(result.sourceShape).toBe('dataString');
  });

  it('reads the body shape (Android FCM JSON string wrap)', () => {
    const result = extractPushPayload({ data: { body: JSON.stringify(WORKER_PAYLOAD) } });
    expect(result.eventType).toBe('ACTIVITY_UPLOADED');
    expect(result.activityId).toBe('a99');
    expect(result.athleteId).toBe('i12345');
    expect(result.sourceShape).toBe('body');
  });

  it('reads a flat data object (the shape the worker sends)', () => {
    const result = extractPushPayload({ data: WORKER_PAYLOAD });
    expect(result.eventType).toBe('ACTIVITY_UPLOADED');
    expect(result.activityId).toBe('a99');
    expect(result.athleteId).toBe('i12345');
    expect(result.sourceShape).toBe('flat');
  });

  it('reads a nested data.data object', () => {
    const result = extractPushPayload({ data: { data: WORKER_PAYLOAD } });
    expect(result.eventType).toBe('ACTIVITY_UPLOADED');
    expect(result.athleteId).toBe('i12345');
    expect(result.sourceShape).toBe('nested');
  });

  it('prefers dataString over other shapes when several are present', () => {
    const result = extractPushPayload({
      data: {
        dataString: JSON.stringify({ ...WORKER_PAYLOAD, activity_id: 'from-string' }),
        event_type: 'WELLNESS_UPDATED',
      },
    });
    expect(result.activityId).toBe('from-string');
    expect(result.sourceShape).toBe('dataString');
  });

  vaultIt('falls through garbage JSON in dataString to the flat shape', () => {
    const result = extractPushPayload({ data: { dataString: '{not json', ...WORKER_PAYLOAD } });
    expect(result.eventType).toBe('ACTIVITY_UPLOADED');
    expect(result.sourceShape).toBe('flat');
  });

  vaultIt('tolerates a null activity_id (non-activity events)', () => {
    const result = extractPushPayload({
      data: { event_type: 'WELLNESS_UPDATED', athlete_id: 'i1', activity_id: null },
    });
    expect(result.eventType).toBe('WELLNESS_UPDATED');
    expect(result.activityId).toBeUndefined();
    expect(result.sourceShape).toBe('flat');
  });

  it('stringifies a numeric activity_id', () => {
    const result = extractPushPayload({
      data: { event_type: 'ACTIVITY_UPLOADED', activity_id: 123 },
    });
    expect(result.activityId).toBe('123');
  });

  // The shape a visible tray push arrives in, which reaches the task only
  // while the app is in the foreground.
  it('returns none when there is no event_type anywhere', () => {
    const result = extractPushPayload({ notification: { title: 'Activity Recorded' } });
    expect(result.eventType).toBeUndefined();
    expect(result.sourceShape).toBe('none');
    expect(result.rawKeys).toEqual(['notification']);
  });

  vaultIt('never throws on undefined, null, or primitive input', () => {
    for (const input of [undefined, null, 42, 'string', []]) {
      const result = extractPushPayload(input);
      expect(result.sourceShape).toBe('none');
      expect(result.eventType).toBeUndefined();
    }
  });
});

describe('a link wake push', () => {
  const WAKE = { event_type: 'LINK_WAKE', wake: 'wake-id-1', kind: 'visible' };

  it('reads the wake id and its kind in every wrapping, with no athlete', () => {
    for (const data of [
      { dataString: JSON.stringify(WAKE) },
      { body: JSON.stringify(WAKE) },
      WAKE,
      { data: WAKE },
    ]) {
      const result = extractPushPayload({ data });
      expect(result.eventType).toBe('LINK_WAKE');
      expect(result.athleteId).toBeUndefined();
      expect(result.wake).toEqual({ id: 'wake-id-1', kind: 'visible' });
    }
  });

  it('is quiet when it names no kind or one it does not know', () => {
    for (const kind of [undefined, 'loud', 3]) {
      const { wake } = extractPushPayload({ data: { ...WAKE, kind } });
      expect(wake).toEqual({ id: 'wake-id-1', kind: 'quiet' });
    }
  });

  vaultIt('carries no wake when the id is missing or the event is another', () => {
    expect(
      extractPushPayload({ data: { event_type: 'LINK_WAKE', kind: 'visible' } }).wake
    ).toBeUndefined();
    expect(
      extractPushPayload({ data: { event_type: 'LINK_WAKE', wake: '' } }).wake
    ).toBeUndefined();
    expect(
      extractPushPayload({ data: { event_type: 'WELLNESS_UPDATED', wake: 'x' } }).wake
    ).toBeUndefined();
  });

  it('is read from a notification response the same way, for the tap', () => {
    expect(linkWakeOf({ body: JSON.stringify(WAKE) })).toEqual({
      id: 'wake-id-1',
      kind: 'visible',
    });
    expect(linkWakeOf({ activityId: 'a1' })).toBeNull();
    expect(linkWakeOf(undefined)).toBeNull();
  });

  it('names no tap target of its own, so a tap is routed by the wake handler', () => {
    expect(tapTargetFromPushData(WAKE)).toBeNull();
  });
});
