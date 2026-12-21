import {
  addRecording,
  type RecordingEntry,
} from '../../../modules/veloqrs/src/delegates/recordings';
import type { DelegateHost } from '../../../modules/veloqrs/src/delegates/host';

it('throws instead of reporting an existing recording when closed', () => {
  const host = { ready: false } as DelegateHost;
  expect(() => addRecording(host, { id: 'closed' } as RecordingEntry)).toThrow(
    'Engine not initialised'
  );
});
