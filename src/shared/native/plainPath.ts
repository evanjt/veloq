/**
 * The plain filesystem path a native call takes: a `file://` URI with its scheme
 * removed, and any other string as it is. Native file APIs read their argument
 * as a path, so a URI handed through names a relative directory of that name.
 */
export function plainPath(path: string): string {
  return path.startsWith('file://') ? path.slice('file://'.length) : path;
}

/**
 * The `file://` URI a file API reads its argument as: a plain absolute path gets the scheme,
 * and a URI is returned as it is. The inverse of `plainPath`, so a destination given either way
 * reaches the same file.
 */
export function fileUri(path: string): string {
  return path.startsWith('file://') ? path : `file://${path}`;
}
