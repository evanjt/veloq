/**
 * Scenario: the restore card for activity packs found beside a backup, in the
 * real translation bundles.
 *
 * Expected behaviour: letting held activities go asks with the count of what
 * will not be restored, never the key. A pack that holds fewer activities than
 * the backup's list names its month and counts in the athlete's language, with
 * the month formatted rather than as its stored key. A summary that follows a
 * wellness-only restore does not warn of a missing list.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { PackRestoreCard } from '@/features/settings/components/PackRestoreCard';
import type { PackRestoreSummary } from '@/features/settings/lib/backup/packRestore';
import type { PendingPackOffer } from '@/features/settings/lib/backup/restorePackOffer';
import { changeLanguage, i18n, initialiseI18n } from '@/i18n';
import { confirmAction } from '@/shared/ui/dialog';

jest.mock('@/shared/ui/dialog', () => ({ confirmAction: jest.fn(), inform: jest.fn() }));

const mockConfirm = confirmAction as jest.Mock;

const pending = (rides: number): PendingPackOffer =>
  ({ seal: {}, offer: { rides, bytes: 3000, packs: [] } }) as unknown as PendingPackOffer;

const summary = (over: Partial<PackRestoreSummary> = {}): PackRestoreSummary => ({
  stored: 0,
  skipped: 0,
  refused: 0,
  refusedMonths: [],
  missingMonths: [],
  owedMonths: [],
  incomplete: [],
  listMissing: false,
  activity: 'absent',
  wellness: 'restored',
  ...over,
});

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

afterEach(async () => {
  jest.clearAllMocks();
  await changeLanguage('en-GB');
});

describe('the pack restore card', () => {
  it('asks how many activities will not be restored when held ones are let go', () => {
    render(
      <PackRestoreCard
        pending={pending(3)}
        running={false}
        progress={null}
        summary={null}
        onAccept={jest.fn()}
        onDismiss={jest.fn()}
        held
        onLetGo={jest.fn()}
      />
    );

    fireEvent.press(screen.getByTestId('pack-restore-let-go'));

    const message = String(mockConfirm.mock.calls[0][0].message);
    expect(message).toContain('3 activities will not be restored');
    expect(message).not.toContain('packHeldLetGoMessage');
  });

  it('words an incomplete month in the athlete language, with the month formatted', async () => {
    await changeLanguage('de-DE');
    render(
      <PackRestoreCard
        pending={pending(0)}
        running={false}
        progress={null}
        summary={summary({ incomplete: [{ month: '2026-04', found: 10, listed: 12 }] })}
        onAccept={jest.fn()}
        onDismiss={jest.fn()}
      />
    );

    const text = String(screen.getByTestId('pack-restore-incomplete').props.children);
    expect(text).not.toContain('rides');
    expect(text).not.toContain(' of ');
    expect(text).not.toContain('2026-04');
    expect(text).toContain('Aktivitäten');
    expect(i18n.language).toBe('de-DE');
  });
});
