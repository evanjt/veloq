import { BODY_STORED_CHANNEL, payloadKind } from '@/shared/native/engineChannels';

describe('payloadKind', () => {
  it('reads the kind an announcement names', () => {
    expect(payloadKind({ kind: 'wellness', activityId: '' })).toBe('wellness');
  });

  it('names the channel the engine announces stored bodies on', () => {
    expect(BODY_STORED_CHANNEL).toBe('bodyStored');
  });
});
