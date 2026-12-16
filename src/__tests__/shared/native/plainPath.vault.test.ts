/**
 * Scenario: a file URI from the picker or the file system reaches a native call that reads its
 * argument as a plain path, and a plain destination reaches a file API that reads a URI.
 *
 * Expected behaviour: the `file://` scheme is removed and nothing else changes; a plain path
 * passes through as it is, and the empty string stays empty. `fileUri` is the inverse: it adds
 * the scheme to a plain absolute path and returns a URI as it is.
 */

import { fileUri, plainPath } from '@/shared/native/plainPath';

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

describe('fileUri', () => {
  it('adds the file scheme to a plain absolute path', () => {
    expect(fileUri('/cache/out')).toBe('file:///cache/out');
  });

  it('returns a file URI as it is', () => {
    expect(fileUri('file:///cache/out')).toBe('file:///cache/out');
  });

  it('reaches the same file from either form', () => {
    expect(plainPath(fileUri('/cache/out'))).toBe('/cache/out');
    expect(fileUri(plainPath('file:///cache/out'))).toBe('file:///cache/out');
  });
});
