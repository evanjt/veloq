/**
 * What a backup destination's row offers. Each row carries at most one trailing action, its
 * primary, and anything that stops or removes the destination sits in the row's overflow, so a
 * removal is never one tap beside a setup button.
 */

export type DestinationAction =
  | 'folderChoose'
  | 'folderChange'
  | 'folderStop'
  | 'folderRemove'
  | 'driveSignIn'
  | 'driveSignOut'
  | 'webdavSetUp'
  | 'webdavEdit'
  | 'webdavRemove';

export type DestinationActionState =
  | { carrier: 'folder'; set: boolean; platform: 'android' | 'ios' }
  | { carrier: 'googleDrive'; set: boolean; signInFailed: boolean }
  | { carrier: 'webdav'; set: boolean; unread?: boolean };

interface DestinationActions {
  primary: DestinationAction | null;
  more: DestinationAction[];
}

export function destinationActions(state: DestinationActionState): DestinationActions {
  if (state.carrier === 'folder') {
    if (!state.set) return { primary: 'folderChoose', more: [] };
    return {
      primary: 'folderChange',
      more: [state.platform === 'android' ? 'folderStop' : 'folderRemove'],
    };
  }
  if (state.carrier === 'googleDrive') {
    return {
      primary: !state.set || state.signInFailed ? 'driveSignIn' : null,
      more: state.set ? ['driveSignOut'] : [],
    };
  }
  // A server whose stored config has not settled is neither set up nor absent, so no action is offered.
  if (state.unread) return { primary: null, more: [] };
  if (state.set) return { primary: 'webdavEdit', more: ['webdavRemove'] };
  return { primary: 'webdavSetUp', more: [] };
}
