/**
 * Scenario: a file URI from the picker or the file system reaches a native call that reads its
 * argument as a plain path.
 *
 * Expected behaviour: the `file://` scheme is removed and nothing else changes; a plain path
 * passes through as it is, and the empty string stays empty.
 */

import { plainPath } from '@/shared/native/plainPath';

describe('plainPath', () => {
  it('removes the file scheme from a file URI', () => {
    expect(plainPath('file:///data/user/0/app/files/routes.db')).toBe(
      '/data/user/0/app/files/routes.db'
    );
  });

  it('passes a plain path through unchanged', () => {
    expect(plainPath('/data/user/0/app/files/routes.db')).toBe('/data/user/0/app/files/routes.db');
  });

  it('keeps a relative path as it is', () => {
    expect(plainPath('Documents/Veloq')).toBe('Documents/Veloq');
  });

  it('keeps the empty string empty', () => {
    expect(plainPath('')).toBe('');
  });

  it('removes only a leading scheme', () => {
    expect(plainPath('/tmp/file://kept')).toBe('/tmp/file://kept');
  });
});
