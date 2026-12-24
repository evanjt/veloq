import { backupLeadAction } from '@/features/settings/lib/backup/backupLeadAction';

describe('backupLeadAction', () => {
  it('leads with Save key while the key is unsaved', () => {
    expect(backupLeadAction({ keySaved: false, running: false, kind: 'backup' })).toBe('saveKey');
  });

  it('leads with Back up now when the key is saved and nothing runs', () => {
    expect(backupLeadAction({ keySaved: true, running: false, kind: 'backup' })).toBe('backUpNow');
  });

  it('leads with Cancel while a backup runs, whatever the key', () => {
    expect(backupLeadAction({ keySaved: false, running: true, kind: 'backup' })).toBe('cancel');
    expect(backupLeadAction({ keySaved: true, running: true, kind: 'backup' })).toBe('cancel');
  });
});

describe('backupLeadAction for an export', () => {
  it('leads with Export while the key is unsaved, since the plain file needs no key', () => {
    expect(backupLeadAction({ keySaved: false, running: false, kind: 'export' })).toBe('export');
  });

  it('leads with Export when the key is saved and nothing runs', () => {
    expect(backupLeadAction({ keySaved: true, running: false, kind: 'export' })).toBe('export');
  });

  it('leads with the running state while an export runs, whatever the key', () => {
    expect(backupLeadAction({ keySaved: false, running: true, kind: 'export' })).toBe('exporting');
    expect(backupLeadAction({ keySaved: true, running: true, kind: 'export' })).toBe('exporting');
  });
});
