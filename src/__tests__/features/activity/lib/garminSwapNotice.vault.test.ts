/**
 * Scenario: the engine answers a swap or an undo with an outcome.
 *
 * Expected behaviour: each outcome says what happened to intervals.icu's file in
 * its own words, only a swap that landed or was restored offers a fresh read of
 * the activity, and a swap that wrote a different file keeps Undo in reach.
 */

import { FfiSwapOutcome } from 'veloqrs';

import {
  garminAutoSwapStoppedNotice,
  garminSwapNotice,
} from '@/features/activity/lib/garminSwapNotice';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

describe('garminSwapNotice', () => {
  it('names a swap that landed and one that was undone', () => {
    expect(garminSwapNotice(FfiSwapOutcome.Replaced, 'swap')).toMatchObject({
      key: 'activity.garminSwap.replaced',
      tone: 'success',
      rereads: true,
    });
    expect(garminSwapNotice(FfiSwapOutcome.Restored, 'undo')).toMatchObject({
      key: 'activity.garminSwap.restored',
      tone: 'success',
      rereads: true,
    });
  });

  it('says a refusal changed nothing', () => {
    expect(garminSwapNotice(FfiSwapOutcome.Refused, 'swap')).toEqual({
      key: 'activity.garminSwap.refused',
      tone: 'error',
      rereads: false,
    });
  });

  it('reports a different file than the one sent, and re-reads because the file did change', () => {
    expect(garminSwapNotice(FfiSwapOutcome.Mismatch, 'swap')).toEqual({
      key: 'activity.garminSwap.mismatch',
      tone: 'error',
      rereads: true,
    });
  });

  it('keeps permission, sign-in and Garmin failures apart', () => {
    const keys = [
      FfiSwapOutcome.PermissionBlocked,
      FfiSwapOutcome.AuthExpired,
      FfiSwapOutcome.GarminUnavailable,
      FfiSwapOutcome.Failed,
      FfiSwapOutcome.NotEligible,
      FfiSwapOutcome.Unchanged,
    ].map((outcome) => garminSwapNotice(outcome, 'swap').key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(key).toMatch(/^activity\.garminSwap\./);
  });

  it('says a failed undo is an undo failure', () => {
    expect(garminSwapNotice(FfiSwapOutcome.Failed, 'undo').key).toBe(
      'activity.garminSwap.undoFailed'
    );
  });

  it('words each token an automatic pass can stop on as that outcome', () => {
    expect(garminAutoSwapStoppedNotice('mismatch').key).toBe('activity.garminSwap.mismatch');
    expect(garminAutoSwapStoppedNotice('refused').key).toBe('activity.garminSwap.refused');
    expect(garminAutoSwapStoppedNotice('permissionblocked').key).toBe(
      'activity.garminSwap.permission'
    );
    expect(garminAutoSwapStoppedNotice('authexpired').key).toBe('activity.garminSwap.signedOut');
  });

  it('words a stored English sentence or an unknown token as the failed line', () => {
    for (const stored of [
      'intervals.icu holds a different file than the one sent',
      'Refused',
      'constructor',
      '',
    ]) {
      expect(garminAutoSwapStoppedNotice(stored)).toEqual({
        key: 'activity.garminSwap.failed',
        tone: 'error',
        rereads: false,
      });
    }
  });
});
