/**
 * Scenario: the preview summary can hold several problems at once.
 * Expected behaviour: one notice shows, the most urgent, and the two migrating states are one.
 */

import { previewNotice, type PreviewNoticeState } from '@/features/routes/lib/previewNotice';

const idle: PreviewNoticeState = {
  currentFailed: false,
  status: 'idle',
  refusalKey: null,
  migrating: false,
  hasResult: false,
  awaitingDetection: null,
};

describe('previewNotice', () => {
  it('is none when nothing is wrong', () => {
    expect(previewNotice(idle)).toBeNull();
    expect(previewNotice({ ...idle, awaitingDetection: 0 })).toBeNull();
  });

  it('returns only the migrating notice given migrating, a result and a stale catalogue', () => {
    const notice = previewNotice({
      ...idle,
      migrating: true,
      hasResult: true,
      awaitingDetection: 3,
    });
    expect(notice?.testID).toBe('preview-migrating');
    expect(notice?.tone).toBe('secondary');
  });

  it('says one migrating state whether or not a run has a result', () => {
    expect(previewNotice({ ...idle, migrating: true })?.testID).toBe('preview-migrating');
    expect(previewNotice({ ...idle, migrating: true, hasResult: true })?.testID).toBe(
      'preview-migrating'
    );
  });

  it('puts a failure of the current catalogue above an error, a pool and a refusal', () => {
    const all: PreviewNoticeState = {
      currentFailed: true,
      status: 'error',
      refusalKey: 'settings.previewRefusedBusy',
      migrating: true,
      hasResult: true,
      awaitingDetection: 3,
    };
    expect(previewNotice(all)?.testID).toBe('preview-current-failed');
    expect(previewNotice({ ...all, currentFailed: false })?.testID).toBe('preview-failed');
    expect(previewNotice({ ...all, currentFailed: false, status: 'pool_unusable' })?.testID).toBe(
      'preview-pool-unusable'
    );
    expect(previewNotice({ ...all, currentFailed: false, status: 'done' })?.testID).toBe(
      'preview-refusal'
    );
  });

  it('names the stale count last', () => {
    const notice = previewNotice({ ...idle, awaitingDetection: 3 });
    expect(notice).toMatchObject({
      testID: 'preview-stale-catalogue',
      key: 'settings.previewStaleCatalogue',
      count: 3,
    });
  });
});
