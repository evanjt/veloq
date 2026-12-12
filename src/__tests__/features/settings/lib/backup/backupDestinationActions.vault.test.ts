import {
  destinationActions,
  type DestinationActionState,
} from '@/features/settings/lib/backup/backupDestinationActions';

const states: DestinationActionState[] = [
  { carrier: 'folder', set: false, platform: 'android' },
  { carrier: 'folder', set: true, platform: 'android' },
  { carrier: 'folder', set: false, platform: 'ios' },
  { carrier: 'folder', set: true, platform: 'ios' },
  { carrier: 'googleDrive', set: false, signInFailed: false },
  { carrier: 'googleDrive', set: false, signInFailed: true },
  { carrier: 'googleDrive', set: true, signInFailed: false },
  { carrier: 'googleDrive', set: true, signInFailed: true },
  { carrier: 'webdav', set: false },
  { carrier: 'webdav', set: true },
];

describe('destinationActions', () => {
  it('leads a folder with Choose, then Change with Stop on Android or Remove on iOS in the overflow', () => {
    expect(destinationActions(states[0]!)).toEqual({ primary: 'folderChoose', more: [] });
    expect(destinationActions(states[1]!)).toEqual({
      primary: 'folderChange',
      more: ['folderStop'],
    });
    expect(destinationActions(states[2]!)).toEqual({ primary: 'folderChoose', more: [] });
    expect(destinationActions(states[3]!)).toEqual({
      primary: 'folderChange',
      more: ['folderRemove'],
    });
  });

  it('leads Drive with Sign in when signed out or after a sign-in failure, Sign out only in the overflow', () => {
    expect(destinationActions(states[4]!)).toEqual({ primary: 'driveSignIn', more: [] });
    expect(destinationActions(states[5]!)).toEqual({ primary: 'driveSignIn', more: [] });
    expect(destinationActions(states[6]!)).toEqual({ primary: null, more: ['driveSignOut'] });
    expect(destinationActions(states[7]!)).toEqual({
      primary: 'driveSignIn',
      more: ['driveSignOut'],
    });
  });

  it('leads WebDAV with Set up, then Edit with Remove in the overflow', () => {
    expect(destinationActions(states[8]!)).toEqual({ primary: 'webdavSetUp', more: [] });
    expect(destinationActions(states[9]!)).toEqual({
      primary: 'webdavEdit',
      more: ['webdavRemove'],
    });
  });

  it('never leads with a removing action', () => {
    for (const state of states) {
      expect(destinationActions(state).primary ?? '').not.toMatch(/Stop|Remove|SignOut/);
    }
  });
});
